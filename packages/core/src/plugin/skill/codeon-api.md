## [API]

When the API flag is enabled, Codeon exposes a local API and a `codeon://` fetch scheme. Fetch `codeon://openapi.json` for the API schema, or read the API reference files attached to this skill under `api/`.

Common endpoints:

- `GET /api/session` and `POST /api/session` list and create sessions.
- `POST /api/session/{sessionID}/prompt` sends a user message.
- `GET /api/model` and `GET /api/provider` list models and providers.
- `POST /api/session/{sessionID}/compact` compacts a session.
- `GET /api/skill` lists available skills.

Use `codeon://` URLs only in the local environment. Never use it from a confined workspace.
