use cpal::traits::{DeviceTrait, HostTrait};
use serde::{Deserialize, Serialize};

use crate::AudioError;

/// Enumerated OS audio output device capability description.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub host_name: String,
    pub is_default: bool,
    pub max_channels: u16,
    pub default_sample_rate_hz: u32,
    pub channel_pairs: Vec<ChannelPairOption>,
}

/// Stereo output pair mapping for multi-channel audio interfaces (1-based display labels).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelPairOption {
    /// Zero-based starting output channel index.
    pub start_index: usize,
    /// Human-readable PA label (e.g. `"Out 1-2"`, `"Out 3-4"`).
    pub label: String,
}

/// Active output stream status reported honestly to the top status bar.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveStreamFormat {
    pub device_name: String,
    pub host_name: String,
    pub exclusive_mode: bool,
    pub sample_rate_hz: u32,
    pub sample_format: String,
    pub channels: u16,
    pub channel_pair_start: usize,
    pub channel_pair_label: String,
    pub buffer_frames: u32,
    pub latency_ms: f64,
    pub connected: bool,
    pub last_error: Option<String>,
}

impl Default for ActiveStreamFormat {
    fn default() -> Self {
        Self {
            device_name: "未連接輸出裝置".to_string(),
            host_name: host_display_name(),
            exclusive_mode: false,
            sample_rate_hz: 48_000,
            sample_format: "f32".to_string(),
            channels: 2,
            channel_pair_start: 0,
            channel_pair_label: "Out 1-2".to_string(),
            buffer_frames: 512,
            latency_ms: 10.7,
            connected: false,
            last_error: None,
        }
    }
}

/// Build stereo channel pair options (`Out 1-2`, `Out 3-4`, ...) for an interface with `max_channels`.
pub fn build_channel_pairs(max_channels: u16) -> Vec<ChannelPairOption> {
    let ch = max_channels.max(1) as usize;
    if ch == 1 {
        return vec![ChannelPairOption {
            start_index: 0,
            label: "Out 1 (Mono)".to_string(),
        }];
    }
    let mut pairs = Vec::new();
    let mut i = 0;
    while i + 1 < ch {
        pairs.push(ChannelPairOption {
            start_index: i,
            label: format!("Out {}-{}", i + 1, i + 2),
        });
        i += 2;
    }
    pairs
}

pub fn host_display_name() -> String {
    let host = cpal::default_host();
    let raw = host.id().name();
    match raw {
        "WASAPI" | "wasapi" => "WASAPI".to_string(),
        "CoreAudio" | "coreaudio" => "CoreAudio".to_string(),
        other => other.to_string(),
    }
}

/// Enumerate all available system audio output devices.
pub fn list_output_devices() -> Result<Vec<AudioDeviceInfo>, AudioError> {
    let host = cpal::default_host();
    let host_name = host_display_name();
    let default_name = host
        .default_output_device()
        .and_then(|d| d.name().ok());

    let devices = host
        .output_devices()
        .map_err(|e| AudioError::Device(format!("failed to enumerate output devices: {e}")))?;

    let mut result = Vec::new();
    for device in devices {
        let Ok(name) = device.name() else {
            continue;
        };
        let (max_channels, default_sr) = match device.default_output_config() {
            Ok(cfg) => (cfg.channels(), cfg.sample_rate().0),
            Err(_) => (2, 48_000),
        };
        let is_default = default_name.as_deref() == Some(name.as_str());
        result.push(AudioDeviceInfo {
            id: name.clone(),
            name,
            host_name: host_name.clone(),
            is_default,
            max_channels,
            default_sample_rate_hz: default_sr,
            channel_pairs: build_channel_pairs(max_channels),
        });
    }

    // Put OS default device first for immediate clarity.
    result.sort_by(|a, b| b.is_default.cmp(&a.is_default).then(a.name.cmp(&b.name)));
    Ok(result)
}

/// Find a `cpal::Device` matching `preferred_name`, or fall back to OS default if `None`.
///
/// When `preferred_name` is explicitly requested (`Some`) and missing, returns an error rather than
/// silently redirecting audio to laptop speakers (PA Safety rule).
pub fn resolve_output_device(preferred_name: Option<&str>) -> Result<cpal::Device, AudioError> {
    let host = cpal::default_host();
    if let Some(target) = preferred_name {
        if let Ok(devices) = host.output_devices() {
            for dev in devices {
                if dev.name().ok().as_deref() == Some(target) {
                    return Ok(dev);
                }
            }
        }
        return Err(AudioError::Device(format!(
            "selected output device '{target}' is not connected"
        )));
    }

    host.default_output_device()
        .ok_or_else(|| AudioError::Device("no default audio output device found".to_string()))
}
