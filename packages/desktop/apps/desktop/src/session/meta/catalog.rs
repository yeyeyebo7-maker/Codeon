//! Row lookup and family costs for a large session catalog.

pub use codeon_runtime::catalog::*;

pub(crate) static CATALOG: codeon_kernel::Slot<Catalog> = codeon_kernel::Slot::new();
