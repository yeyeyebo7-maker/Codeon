export type ProjectTemplateId = 'blank' | 'website' | 'node-ts' | 'python'

export const PROJECT_TEMPLATE_IDS: ProjectTemplateId[] = ['blank', 'website', 'node-ts', 'python']

const TEMPLATE_FILES: Record<Exclude<ProjectTemplateId, 'blank'>, Record<string, string>> = {
  website: {
    'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>My website</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body>
    <main class="page">
      <p class="eyebrow">Welcome</p>
      <h1>My website</h1>
      <p class="lead">Edit <code>index.html</code>, <code>styles.css</code>, and <code>script.js</code> to make it yours.</p>
      <button id="counter" class="button" type="button">Clicked 0 times</button>
    </main>
    <script src="script.js"></script>
  </body>
</html>
`,
    'styles.css': `:root {
  color-scheme: light dark;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  --bg: #f7f7f8;
  --text: #17181a;
  --muted: #5f6672;
  --accent: #2563eb;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 32px;
  background: var(--bg);
  color: var(--text);
}

.page {
  max-width: 640px;
}

.eyebrow {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--accent);
}

h1 {
  margin: 0 0 12px;
  font-size: clamp(2rem, 6vw, 3.5rem);
  line-height: 1.05;
  letter-spacing: -0.03em;
}

.lead {
  margin: 0 0 24px;
  font-size: 1.05rem;
  line-height: 1.6;
  color: var(--muted);
}

code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.92em;
}

.button {
  border: 0;
  border-radius: 10px;
  padding: 12px 18px;
  font: inherit;
  font-weight: 600;
  color: #ffffff;
  background: var(--accent);
  cursor: pointer;
}

.button:hover {
  filter: brightness(1.08);
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f1115;
    --text: #f2f4f8;
    --muted: #9aa3b2;
    --accent: #60a5fa;
  }
}
`,
    'script.js': `const button = document.getElementById('counter')
let clicks = 0

button?.addEventListener('click', () => {
  clicks += 1
  button.textContent = \`Clicked \${clicks} \${clicks === 1 ? 'time' : 'times'}\`
})
`,
  },
  'node-ts': {
    'package.json': `{
  "name": "my-node-project",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "start": "tsx src/index.ts",
    "typecheck": "tsc --noEmit"
  },
  "devDependencies": {
    "tsx": "^4.19.0",
    "typescript": "^5.6.0"
  }
}
`,
    'tsconfig.json': `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "noEmit": true
  },
  "include": ["src"]
}
`,
    'src/index.ts': `function greet(name: string): string {
  return \`Hello, \${name}!\`
}

console.log(greet('world'))
`,
    'README.md': `# My Node project

A small TypeScript project for Node.js.

## Run

\`\`\`bash
npm install
npm run dev
npm start
npm run typecheck
\`\`\`

The scripts are: dev (auto-reload), start (one-time run), and typecheck.

\`\`\`bash
# Edit src/index.ts, then run npm run dev again.
\`\`\`
`,
  },
  python: {
    'main.py': `def greet(name: str) -> str:
    return f"Hello, {name}!"


if __name__ == "__main__":
    print(greet("world"))
`,
    'requirements.txt': `# Add Python packages here, one per line.
`,
    'README.md': `# My Python project

A small Python starter project.

## Run

\`\`\`bash
python main.py
\`\`\`

Install extra packages with:

\`\`\`bash
pip install -r requirements.txt
\`\`\`
`,
  },
}

export function normalizeProjectTemplate(value: unknown): ProjectTemplateId {
  const id = typeof value === 'string' && value.trim() ? value.trim() : 'blank'
  if (!PROJECT_TEMPLATE_IDS.includes(id as ProjectTemplateId)) {
    throw new Error('Choose a valid project template.')
  }
  return id as ProjectTemplateId
}

export function projectTemplateFiles(id: ProjectTemplateId): Record<string, string> {
  if (id === 'blank') return {}
  return TEMPLATE_FILES[id]
}
