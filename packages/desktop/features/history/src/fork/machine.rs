//! Thin adapter binding `codeon_runtime::machines::fork` to [`crate::rewind::SavedDraft`].

use crate::rewind::SavedDraft;

pub use codeon_runtime::machines::fork::{Surface, TIMEOUT_SECS, Target};

pub type Boundary = codeon_runtime::machines::fork::Boundary<SavedDraft>;
pub type State = codeon_runtime::machines::fork::State<SavedDraft>;
pub type Fork = codeon_runtime::machines::fork::Fork<SavedDraft>;
pub type Event = codeon_runtime::machines::fork::Event<SavedDraft>;
pub type Effect = codeon_runtime::machines::fork::Effect<SavedDraft>;
