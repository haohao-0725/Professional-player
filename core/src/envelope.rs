use serde::{Deserialize, Serialize};

use crate::loudness::{db_to_linear, ENVELOPE_MUTE_DB};
use crate::CoreError;

/// Minimum envelope node gain in dB (values at or below this smoothly snap to linear 0).
pub const ENVELOPE_MIN_DB: f64 = -60.0;
/// Maximum envelope node gain in dB.
pub const ENVELOPE_MAX_DB: f64 = 12.0;

/// Single control node on a track's non-destructive volume automation curve.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvelopeNode {
    pub id: String,
    pub time_ms: u64,
    pub gain_db: f64,
}

/// Non-destructive per-track volume envelope defined by ordered `(time_ms, gain_db)` nodes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeEnvelope {
    pub enabled: bool,
    pub nodes: Vec<EnvelopeNode>,
}

impl Default for VolumeEnvelope {
    fn default() -> Self {
        Self {
            enabled: true,
            nodes: Vec::new(),
        }
    }
}

impl VolumeEnvelope {
    /// Sort nodes by `time_ms` ascending and clamp `gain_db` to `[ENVELOPE_MIN_DB, ENVELOPE_MAX_DB]`.
    pub fn normalize(&mut self) {
        for node in &mut self.nodes {
            if !node.gain_db.is_finite() {
                node.gain_db = 0.0;
            }
            node.gain_db = node.gain_db.clamp(ENVELOPE_MIN_DB, ENVELOPE_MAX_DB);
        }
        self.nodes.sort_by_key(|n| n.time_ms);
    }

    /// Add or replace a node by `id`, preserving time ordering.
    pub fn upsert_node(&mut self, mut node: EnvelopeNode) {
        node.gain_db = node.gain_db.clamp(ENVELOPE_MIN_DB, ENVELOPE_MAX_DB);
        if let Some(existing) = self.nodes.iter_mut().find(|n| n.id == node.id) {
            *existing = node;
        } else {
            self.nodes.push(node);
        }
        self.normalize();
    }

    /// Move an existing node to a new `(time_ms, gain_db)`.
    pub fn move_node(&mut self, id: &str, time_ms: u64, gain_db: f64) -> Result<(), CoreError> {
        let Some(node) = self.nodes.iter_mut().find(|n| n.id == id) else {
            return Err(CoreError::NodeNotFound(id.to_string()));
        };
        node.time_ms = time_ms;
        node.gain_db = gain_db.clamp(ENVELOPE_MIN_DB, ENVELOPE_MAX_DB);
        self.normalize();
        Ok(())
    }

    /// Remove a node by `id`.
    pub fn remove_node(&mut self, id: &str) -> Result<(), CoreError> {
        let before = self.nodes.len();
        self.nodes.retain(|n| n.id != id);
        if self.nodes.len() == before {
            return Err(CoreError::NodeNotFound(id.to_string()));
        }
        Ok(())
    }

    /// Remove all nodes (returning the curve to flat `0.0 dB`).
    pub fn clear(&mut self) {
        self.nodes.clear();
    }

    /// Evaluate gain in dB at `time_ms` using piecewise linear interpolation in dB.
    ///
    /// Returns `0.0` when disabled or empty. Holds the first node's gain before the first
    /// node and the last node's gain after the last node (standard DAW automation behavior).
    pub fn evaluate_db(&self, time_ms: f64) -> f64 {
        if !self.enabled || self.nodes.is_empty() {
            return 0.0;
        }
        if self.nodes.len() == 1 {
            return self.nodes[0].gain_db;
        }
        let first = &self.nodes[0];
        if time_ms <= first.time_ms as f64 {
            return first.gain_db;
        }
        let last = &self.nodes[self.nodes.len() - 1];
        if time_ms >= last.time_ms as f64 {
            return last.gain_db;
        }

        // Binary search for the right bracket node.
        let idx = self
            .nodes
            .partition_point(|n| (n.time_ms as f64) < time_ms);
        if idx == 0 {
            return first.gain_db;
        }
        let left = &self.nodes[idx - 1];
        let right = &self.nodes[idx];
        let span = (right.time_ms as f64) - (left.time_ms as f64);
        if span <= 1e-9 {
            return right.gain_db;
        }
        let t = ((time_ms - left.time_ms as f64) / span).clamp(0.0, 1.0);
        left.gain_db + t * (right.gain_db - left.gain_db)
    }

    /// Evaluate gain as a linear multiplier at `time_ms`.
    /// Values at or below `ENVELOPE_MUTE_DB` (`-60 dB`) cleanly snap to `0.0` linear.
    #[inline]
    pub fn evaluate_linear(&self, time_ms: f64) -> f64 {
        let db = self.evaluate_db(time_ms);
        if db <= ENVELOPE_MUTE_DB + 1e-6 {
            return 0.0;
        }
        db_to_linear(db)
    }
}

/// Bounded undo/redo stack for volume envelope edits.
#[derive(Debug, Clone)]
pub struct EnvelopeHistory {
    undo_stack: Vec<VolumeEnvelope>,
    redo_stack: Vec<VolumeEnvelope>,
    max_entries: usize,
}

impl Default for EnvelopeHistory {
    fn default() -> Self {
        Self::new(100)
    }
}

impl EnvelopeHistory {
    pub fn new(max_entries: usize) -> Self {
        Self {
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
            max_entries: max_entries.max(1),
        }
    }

    /// Record the previous state before applying a mutation.
    pub fn push_snapshot(&mut self, previous: VolumeEnvelope) {
        self.undo_stack.push(previous);
        if self.undo_stack.len() > self.max_entries {
            self.undo_stack.remove(0);
        }
        self.redo_stack.clear();
    }

    pub fn undo(&mut self, current: VolumeEnvelope) -> Option<VolumeEnvelope> {
        let prev = self.undo_stack.pop()?;
        self.redo_stack.push(current);
        Some(prev)
    }

    pub fn redo(&mut self, current: VolumeEnvelope) -> Option<VolumeEnvelope> {
        let next = self.redo_stack.pop()?;
        self.undo_stack.push(current);
        Some(next)
    }

    pub fn can_undo(&self) -> bool {
        !self.undo_stack.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }
}

/// Single-extension `.ppfx` non-destructive per-track adjustment sidecar file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackFxSidecar {
    pub schema_version: u32,
    pub kind: String,
    pub source_name: String,
    pub lufs_enabled: bool,
    pub trim_db: f64,
    pub memo: String,
    pub envelope: VolumeEnvelope,
    #[serde(default)]
    pub in_point_ms: Option<u64>,
    #[serde(default)]
    pub out_point_ms: Option<u64>,
}

impl TrackFxSidecar {
    pub const SCHEMA_VERSION: u32 = 1;
    pub const KIND: &'static str = "pp-track-fx";

    pub fn new(
        source_name: String,
        lufs_enabled: bool,
        trim_db: f64,
        memo: String,
        envelope: VolumeEnvelope,
    ) -> Self {
        Self {
            schema_version: Self::SCHEMA_VERSION,
            kind: Self::KIND.to_string(),
            source_name,
            lufs_enabled,
            trim_db,
            memo,
            envelope,
            in_point_ms: None,
            out_point_ms: None,
        }
    }

    pub fn to_json_pretty(&self) -> Result<String, CoreError> {
        serde_json::to_string_pretty(self).map_err(|e| CoreError::Serialization(e.to_string()))
    }

    pub fn from_json(raw: &str) -> Result<Self, CoreError> {
        let mut parsed: Self =
            serde_json::from_str(raw).map_err(|e| CoreError::Serialization(e.to_string()))?;
        if parsed.schema_version != Self::SCHEMA_VERSION {
            return Err(CoreError::UnsupportedSchemaVersion {
                found: parsed.schema_version,
                expected: Self::SCHEMA_VERSION,
            });
        }
        if parsed.kind != Self::KIND {
            return Err(CoreError::UnexpectedKind {
                found: parsed.kind,
                expected: Self::KIND.to_string(),
            });
        }
        if !parsed.trim_db.is_finite() {
            parsed.trim_db = 0.0;
        }
        parsed.trim_db = parsed.trim_db.clamp(-24.0, 12.0);
        parsed.in_point_ms = parsed.in_point_ms.filter(|&v| v > 0);
        parsed.out_point_ms = match (parsed.in_point_ms, parsed.out_point_ms) {
            (Some(inp), Some(outp)) if outp <= inp + 100 => None,
            (_, Some(outp)) if outp <= 100 => None,
            (_, other) => other,
        };
        parsed.envelope.normalize();
        Ok(parsed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(id: &str, time_ms: u64, gain_db: f64) -> EnvelopeNode {
        EnvelopeNode {
            id: id.to_string(),
            time_ms,
            gain_db,
        }
    }

    #[test]
    fn interpolates_piecewise_db_and_respects_bypass() {
        let mut env = VolumeEnvelope::default();
        env.upsert_node(node("n2", 2000, -6.0));
        env.upsert_node(node("n1", 1000, 0.0));
        env.upsert_node(node("n3", 4000, 0.0));

        assert!((env.evaluate_db(500.0) - 0.0).abs() < 1e-6);
        assert!((env.evaluate_db(1500.0) - (-3.0)).abs() < 1e-6);
        assert!((env.evaluate_db(2000.0) - (-6.0)).abs() < 1e-6);
        assert!((env.evaluate_db(3000.0) - (-3.0)).abs() < 1e-6);
        assert!((env.evaluate_db(9000.0) - 0.0).abs() < 1e-6);

        env.enabled = false;
        assert_eq!(env.evaluate_db(2000.0), 0.0);
        assert_eq!(env.evaluate_linear(2000.0), 1.0);
    }

    #[test]
    fn mute_floor_snaps_to_linear_zero() {
        let mut env = VolumeEnvelope::default();
        env.upsert_node(node("m", 1000, -60.0));
        assert_eq!(env.evaluate_linear(1000.0), 0.0);
    }

    #[test]
    fn undo_redo_history_works() {
        let mut history = EnvelopeHistory::default();
        let mut current = VolumeEnvelope::default();
        history.push_snapshot(current.clone());
        current.upsert_node(node("a", 1000, -4.0));

        assert!(history.can_undo());
        assert!(!history.can_redo());

        current = history.undo(current).expect("undo");
        assert!(current.nodes.is_empty());
        assert!(history.can_redo());

        current = history.redo(current).expect("redo");
        assert_eq!(current.nodes.len(), 1);
    }

    #[test]
    fn ppfx_sidecar_roundtrip() {
        let mut env = VolumeEnvelope::default();
        env.upsert_node(node("n1", 12000, -5.0));
        let sidecar = TrackFxSidecar::new(
            "Opening.wav".to_string(),
            true,
            -1.5,
            "Chorus dip".to_string(),
            env,
        );
        let raw = sidecar.to_json_pretty().expect("serialize");
        let parsed = TrackFxSidecar::from_json(&raw).expect("deserialize");
        assert_eq!(parsed, sidecar);
    }
}
