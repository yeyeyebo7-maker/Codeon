//! Thin adapter binding `codeon_runtime::machines::rewind` to [`SavedDraft`].

use super::SavedDraft;

pub use codeon_runtime::machines::rewind::{DOUBT_SECS, TIMEOUT_SECS};

pub type Rollback = codeon_runtime::machines::rewind::Rollback<SavedDraft>;
pub type Operation = codeon_runtime::machines::rewind::Operation<SavedDraft>;
pub type Doubt = codeon_runtime::machines::rewind::Doubt<SavedDraft>;
pub type State = codeon_runtime::machines::rewind::State<SavedDraft>;
pub type SessionRevert = codeon_runtime::machines::rewind::SessionRevert<SavedDraft>;
pub type Event = codeon_runtime::machines::rewind::Event<SavedDraft>;
pub type Effect = codeon_runtime::machines::rewind::Effect<SavedDraft>;
