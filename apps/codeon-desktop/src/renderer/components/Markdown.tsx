import { useMemo, type MouseEvent } from 'react'
import DOMPurify from 'dompurify'
import { marked } from 'marked'

marked.setOptions({ gfm: true, breaks: true })

export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => {
    try {
      const raw = marked.parse(text, { async: false }) as string
      return DOMPurify.sanitize(raw)
    } catch {
      return ''
    }
  }, [text])

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement | null)?.closest('a')
    if (!anchor) return
    const href = anchor.getAttribute('href')
    if (!href) return
    event.preventDefault()
    if (/^https?:\/\//i.test(href)) void window.codeon.openExternal(href)
  }

  return <div className="markdown" onClick={handleClick} dangerouslySetInnerHTML={{ __html: html }} />
}
