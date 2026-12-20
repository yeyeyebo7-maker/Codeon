import { useMemo } from 'react'

type DiffLine = {
  kind: 'meta' | 'hunk' | 'add' | 'del' | 'ctx' | 'empty'
  oldNo: number | null
  newNo: number | null
  text: string
}

function parsePatch(patch: string): DiffLine[] {
  const lines = patch.replace(/\r\n/g, '\n').split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const out: DiffLine[] = []
  let oldNo: number | null = null
  let newNo: number | null = null

  for (const line of lines) {
    if (line.startsWith('@@')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
      if (match) {
        oldNo = Number(match[1])
        newNo = Number(match[2])
      }
      out.push({ kind: 'hunk', oldNo: null, newNo: null, text: line })
      continue
    }
    if (
      line.startsWith('diff --git') ||
      line.startsWith('index ') ||
      line.startsWith('new file mode') ||
      line.startsWith('deleted file mode') ||
      line.startsWith('similarity index') ||
      line.startsWith('rename ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('Index:') ||
      line.startsWith('===') ||
      line.startsWith('\\')
    ) {
      out.push({ kind: 'meta', oldNo: null, newNo: null, text: line })
      continue
    }
    if (oldNo === null || newNo === null) {
      out.push({ kind: 'meta', oldNo: null, newNo: null, text: line })
      continue
    }
    if (line.startsWith('+')) {
      out.push({ kind: 'add', oldNo: null, newNo, text: line.slice(1) })
      newNo += 1
    } else if (line.startsWith('-')) {
      out.push({ kind: 'del', oldNo, newNo: null, text: line.slice(1) })
      oldNo += 1
    } else if (line.startsWith(' ')) {
      out.push({ kind: 'ctx', oldNo, newNo, text: line.slice(1) })
      oldNo += 1
      newNo += 1
    } else if (line === '') {
      out.push({ kind: 'empty', oldNo, newNo, text: '' })
      oldNo += 1
      newNo += 1
    } else {
      out.push({ kind: 'meta', oldNo: null, newNo: null, text: line })
    }
  }
  return out
}

export function DiffView({
  patch,
  maxLines = 800,
  className = '',
}: {
  patch: string
  maxLines?: number
  className?: string
}) {
  const lines = useMemo(() => parsePatch(patch), [patch])
  const visible = lines.slice(0, maxLines)
  const shortened = lines.length > visible.length

  if (!patch.trim()) {
    return <div className={`diff-empty ${className}`}>No diff available.</div>
  }

  return (
    <div className={`diff-view ${className}`} tabIndex={0} role="region" aria-label="Diff">
      {visible.map((line, index) => {
        if (line.kind === 'meta' || line.kind === 'hunk') {
          return (
            <div className={`diff-row diff-${line.kind}`} key={index}>
              <span className="diff-gutter" />
              <span className="diff-gutter" />
              <span className="diff-code">{line.text}</span>
            </div>
          )
        }
        return (
          <div className={`diff-row diff-${line.kind}`} key={index}>
            <span className="diff-gutter">{line.oldNo ?? ''}</span>
            <span className="diff-gutter">{line.newNo ?? ''}</span>
            <span className="diff-sign">{line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}</span>
            <span className="diff-code">{line.text || ' '}</span>
          </div>
        )
      })}
      {shortened ? (
        <div className="diff-row diff-meta">
          <span className="diff-gutter" />
          <span className="diff-gutter" />
          <span className="diff-code">… diff shortened ({lines.length - visible.length} more lines)</span>
        </div>
      ) : null}
    </div>
  )
}
