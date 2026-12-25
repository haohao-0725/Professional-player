use serde::{Deserialize, Serialize};

use crate::project::{EndAction, TrackItem};

/// Current transport playback state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum PlaybackState {
    #[default]
    Stopped,
    Playing,
    Paused,
    FadingOut,
}

/// Pure transport state snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TransportState {
    pub active_track_index: Option<usize>,
    pub playback: PlaybackState,
    pub position_ms: u64,
    pub duration_ms: u64,
}

/// Deterministic action requested when a track reaches its end.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrackFinishedOutcome {
    /// Loop the current track from 00:00 and keep playing.
    LoopCurrent(usize),
    /// Load the next track at 00:00 and keep PAUSED (ready for Space).
    AdvanceAndPause(usize),
    /// Load the next track at 00:00 and immediately begin PLAYING.
    AdvanceAndPlay(usize),
    /// End of playlist reached; reset position to 00:00 and pause.
    FinishedPlaylist,
}

impl TransportState {
    /// Compute the deterministic next state when the active track finishes playing.
    ///
    /// Always advances the interface to the next track when one exists (unless `Loop`),
    /// and decides whether to play or stay paused based on the finishing track's `EndAction`.
    pub fn on_track_finished(&mut self, tracks: &[TrackItem]) -> TrackFinishedOutcome {
        let Some(idx) = self.active_track_index else {
            self.playback = PlaybackState::Stopped;
            self.position_ms = 0;
            return TrackFinishedOutcome::FinishedPlaylist;
        };
        let Some(current) = tracks.get(idx) else {
            self.active_track_index = None;
            self.playback = PlaybackState::Stopped;
            self.position_ms = 0;
            return TrackFinishedOutcome::FinishedPlaylist;
        };

        match current.end_action {
            EndAction::Loop => {
                self.position_ms = 0;
                self.playback = PlaybackState::Playing;
                TrackFinishedOutcome::LoopCurrent(idx)
            }
            EndAction::PauseAndCueNext => {
                if idx + 1 < tracks.len() {
                    let next = idx + 1;
                    self.active_track_index = Some(next);
                    self.position_ms = 0;
                    self.playback = PlaybackState::Paused;
                    TrackFinishedOutcome::AdvanceAndPause(next)
                } else {
                    self.position_ms = 0;
                    self.playback = PlaybackState::Paused;
                    TrackFinishedOutcome::FinishedPlaylist
                }
            }
            EndAction::AutoContinue => {
                if idx + 1 < tracks.len() {
                    let next = idx + 1;
                    self.active_track_index = Some(next);
                    self.position_ms = 0;
                    self.playback = PlaybackState::Playing;
                    TrackFinishedOutcome::AdvanceAndPlay(next)
                } else {
                    self.position_ms = 0;
                    self.playback = PlaybackState::Paused;
                    TrackFinishedOutcome::FinishedPlaylist
                }
            }
        }
    }

    /// Compute clamped target position for a relative seek (`delta_ms` may be negative).
    pub fn compute_seek_ms(&self, delta_ms: i64) -> u64 {
        let target = (self.position_ms as i64).saturating_add(delta_ms);
        if target <= 0 {
            0
        } else if self.duration_ms > 0 {
            (target as u64).min(self.duration_ms)
        } else {
            target as u64
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::envelope::VolumeEnvelope;

    fn make_track(id: &str, action: EndAction) -> TrackItem {
        TrackItem {
            id: id.to_string(),
            rel_path: format!("{id}.wav"),
            display_name: id.to_string(),
            memo: String::new(),
            end_action: action,
            lufs_enabled: true,
            trim_db: 0.0,
            envelope: VolumeEnvelope::default(),
            analysis: None,
            rendered_from_rel_path: None,
            in_point_ms: None,
            out_point_ms: None,
        }
    }

    #[test]
    fn track_finished_advances_and_obeys_end_action() {
        let tracks = vec![
            make_track("t1", EndAction::PauseAndCueNext),
            make_track("t2", EndAction::AutoContinue),
            make_track("t3", EndAction::Loop),
        ];

        let mut state = TransportState {
            active_track_index: Some(0),
            playback: PlaybackState::Playing,
            position_ms: 120_000,
            duration_ms: 120_000,
        };

        // Track 1 finishes -> advances UI to Track 2 and PAUSES.
        let out1 = state.on_track_finished(&tracks);
        assert_eq!(out1, TrackFinishedOutcome::AdvanceAndPause(1));
        assert_eq!(state.active_track_index, Some(1));
        assert_eq!(state.position_ms, 0);
        assert_eq!(state.playback, PlaybackState::Paused);

        // Track 2 finishes -> advances UI to Track 3 and PLAYS.
        state.playback = PlaybackState::Playing;
        let out2 = state.on_track_finished(&tracks);
        assert_eq!(out2, TrackFinishedOutcome::AdvanceAndPlay(2));
        assert_eq!(state.active_track_index, Some(2));
        assert_eq!(state.playback, PlaybackState::Playing);

        // Track 3 is Loop -> loops Track 3.
        let out3 = state.on_track_finished(&tracks);
        assert_eq!(out3, TrackFinishedOutcome::LoopCurrent(2));
        assert_eq!(state.active_track_index, Some(2));
        assert_eq!(state.playback, PlaybackState::Playing);
    }

    #[test]
    fn seek_clamps_to_bounds() {
        let state = TransportState {
            active_track_index: Some(0),
            playback: PlaybackState::Playing,
            position_ms: 3_000,
            duration_ms: 10_000,
        };
        assert_eq!(state.compute_seek_ms(-5_000), 0);
        assert_eq!(state.compute_seek_ms(20_000), 10_000);
        assert_eq!(state.compute_seek_ms(2_500), 5_500);
    }
}
