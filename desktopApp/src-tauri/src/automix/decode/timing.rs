//! Container timing for formats whose Windows decode delay has been verified.
//! Unknown layouts use the existing Web Audio path instead of guessing offsets.
use super::{DecodeError, MAX_FRAMES, RATE};

pub(super) struct Timing {
    pub skip: usize,
    pub frames: usize,
    pub native_frames: usize,
}

impl Timing {
    pub fn read(bytes: &[u8]) -> Result<Self, DecodeError> {
        let value = wav(bytes)
            .or_else(|| flac(bytes))
            .or_else(|| webm(bytes))
            .ok_or_else(|| {
                DecodeError::new(
                    "unsupported",
                    "Use Web Audio for this container's decoder timing",
                )
            })?;
        if value.frames == 0 || value.frames > MAX_FRAMES {
            return Err(DecodeError::new(
                "limit",
                "AutoMix analysis supports up to 20 minutes",
            ));
        }
        Ok(value)
    }
}
fn frames(count: u64, rate: u32) -> Option<usize> {
    if count == 0 || !(8_000..=192_000).contains(&rate) {
        return None;
    }
    // Match decodeAudioData's flooring after multiplication by the rate ratio.
    Some((count as f64 * (RATE as f64 / rate as f64)).floor() as usize)
}
fn wav(bytes: &[u8]) -> Option<Timing> {
    if bytes.get(..4)? != b"RIFF" || bytes.get(8..12)? != b"WAVE" {
        return None;
    }
    let mut position = 12usize;
    let mut format = None;
    let mut size = None;
    while position.checked_add(8)? <= bytes.len() {
        let tag = bytes.get(position..position + 4)?;
        let length =
            u32::from_le_bytes(bytes.get(position + 4..position + 8)?.try_into().ok()?) as usize;
        let start = position + 8;
        let data = bytes.get(start..start.checked_add(length)?)?;
        if tag == b"fmt " {
            let kind = u16::from_le_bytes(data.get(..2)?.try_into().ok()?);
            let channels = u16::from_le_bytes(data.get(2..4)?.try_into().ok()?);
            let rate = u32::from_le_bytes(data.get(4..8)?.try_into().ok()?);
            let alignment = u16::from_le_bytes(data.get(12..14)?.try_into().ok()?);
            if !matches!(kind, 1 | 3 | 0xfffe) || !(1..=2).contains(&channels) || alignment == 0 {
                return None;
            }
            if kind == 0xfffe
                && !matches!(
                    u16::from_le_bytes(data.get(24..26)?.try_into().ok()?),
                    1 | 3
                )
            {
                return None;
            }
            format = Some((rate, alignment));
        } else if tag == b"data" {
            size = Some(length);
        }
        position = start.checked_add(length)?.checked_add(length % 2)?;
    }
    let (rate, alignment) = format?;
    let count = size?;
    if count % alignment as usize != 0 {
        return None;
    }
    let count = frames((count / alignment as usize) as u64, rate)?;
    Some(Timing {
        skip: 0,
        frames: count,
        native_frames: count,
    })
}
fn flac(bytes: &[u8]) -> Option<Timing> {
    if bytes.get(..4)? != b"fLaC" || bytes.get(4)? & 0x7f != 0 || bytes.get(5..8)? != [0, 0, 34] {
        return None;
    }
    let data = bytes.get(8..42)?;
    let packed = u64::from_be_bytes(data.get(10..18)?.try_into().ok()?);
    let rate = (packed >> 44) as u32;
    let channels = ((packed >> 41) & 7) + 1;
    if channels > 2 {
        return None;
    }
    let count = frames(packed & ((1u64 << 36) - 1), rate)?;
    Some(Timing {
        skip: 0,
        frames: count,
        native_frames: count,
    })
}

#[derive(Clone, Copy)]
struct Element<'a> {
    id: u64,
    data: &'a [u8],
}
fn vint(bytes: &[u8], strip: bool) -> Option<(u64, usize)> {
    let first = *bytes.first()?;
    let count = first.leading_zeros() as usize + 1;
    if count > 8 {
        return None;
    }
    let mut value = if strip {
        (first & (0xffu16 >> count) as u8) as u64
    } else {
        first as u64
    };
    for byte in bytes.get(1..count)? {
        value = (value << 8) | *byte as u64;
    }
    Some((value, count))
}
fn elements(mut bytes: &[u8]) -> Option<Vec<Element<'_>>> {
    let mut result = Vec::new();
    while !bytes.is_empty() {
        if result.len() > 100_000 {
            return None;
        }
        let (id, a) = vint(bytes, false)?;
        if a > 4 {
            return None;
        }
        let (size, b) = vint(bytes.get(a..)?, true)?;
        bytes = bytes.get(a + b..)?;
        let unknown = size == (1u64 << (7 * b)) - 1;
        let size = if unknown && id == 0x18538067 {
            bytes.len()
        } else if unknown && id == 0x1f43b675 {
            cluster_length(bytes)?
        } else {
            usize::try_from(size).ok()?
        };
        result.push(Element {
            id,
            data: bytes.get(..size)?,
        });
        bytes = bytes.get(size..)?;
    }
    Some(result)
}
fn cluster_length(bytes: &[u8]) -> Option<usize> {
    let mut at = 0usize;
    while at < bytes.len() {
        let (id, a) = vint(bytes.get(at..)?, false)?;
        if matches!(
            id,
            0x1f43b675
                | 0x1549a966
                | 0x1654ae6b
                | 0x1c53bb6b
                | 0x114d9b74
                | 0x1254c367
                | 0x1941a469
                | 0x1043a770
        ) {
            break;
        }
        let (size, b) = vint(bytes.get(at + a..)?, true)?;
        if size == (1u64 << (7 * b)) - 1 {
            return None;
        }
        at = at
            .checked_add(a + b)?
            .checked_add(usize::try_from(size).ok()?)?;
        if at > bytes.len() {
            return None;
        }
    }
    Some(at)
}
fn integer(bytes: &[u8]) -> Option<u64> {
    if bytes.is_empty() || bytes.len() > 8 {
        return None;
    }
    Some(
        bytes
            .iter()
            .fold(0, |value, byte| (value << 8) | *byte as u64),
    )
}
fn child<'a>(items: &[Element<'a>], id: u64) -> Option<&'a [u8]> {
    items
        .iter()
        .find(|item| item.id == id)
        .map(|item| item.data)
}
fn opus_duration(packet: &[u8]) -> Option<u64> {
    let toc = *packet.first()?;
    let config = toc >> 3;
    let per = if config < 12 {
        [480, 960, 1920, 2880][(config & 3) as usize]
    } else if config < 16 {
        [480, 960][(config & 1) as usize]
    } else {
        [120, 240, 480, 960][(config & 3) as usize]
    };
    let count = match toc & 3 {
        0 => 1,
        1 | 2 => 2,
        _ => (packet.get(1)? & 63) as u64,
    };
    let duration = per * count;
    (duration > 0 && duration <= 5760).then_some(duration)
}
fn webm(bytes: &[u8]) -> Option<Timing> {
    if bytes.get(..4)? != [0x1a, 0x45, 0xdf, 0xa3] {
        return None;
    }
    let top = elements(bytes)?;
    let segment = elements(child(&top, 0x18538067)?)?;
    let info = elements(child(&segment, 0x1549a966)?)?;
    let scale = child(&info, 0x2ad7b1)
        .and_then(integer)
        .unwrap_or(1_000_000);
    if !(1_000..=10_000_000).contains(&scale) {
        return None;
    }
    let tracks = elements(child(&segment, 0x1654ae6b)?)?;
    let audio = tracks
        .iter()
        .filter(|track| track.id == 0xae)
        .filter_map(|track| elements(track.data))
        .find(|fields| child(fields, 0x83).and_then(integer) == Some(2))?;
    if child(&audio, 0x86)? != b"A_OPUS" {
        return None;
    }
    let number = integer(child(&audio, 0xd7)?)?;
    let private = child(&audio, 0x63a2)?;
    if private.get(..8)? != b"OpusHead" || *private.get(9)? > 2 {
        return None;
    }
    let preskip = u16::from_le_bytes(private.get(10..12)?.try_into().ok()?) as u64;
    let delay = child(&audio, 0x56aa)
        .and_then(integer)
        .unwrap_or(preskip * 1_000_000_000 / 48_000);
    if delay > 10_000_000_000 {
        return None;
    }
    let rounded_delay = ((delay + scale / 2) / scale) * scale;
    let browser_skip = (rounded_delay * 48_000 + 500_000_000) / 1_000_000_000;
    if browser_skip < preskip || browser_skip - preskip > 480 {
        return None;
    }
    let mut total = 0u64;
    let mut padding = 0u64;
    let mut first = true;
    let mut previous_end: Option<f64> = None;
    for cluster in segment.iter().filter(|element| element.id == 0x1f43b675) {
        let fields = elements(cluster.data)?;
        let base = integer(child(&fields, 0xe7)?)?;
        if base > 1201 * 1_000_000_000 / scale {
            return None;
        }
        for field in fields
            .iter()
            .filter(|field| matches!(field.id, 0xa3 | 0xa0))
        {
            let group = if field.id == 0xa0 {
                elements(field.data)?
            } else {
                Vec::new()
            };
            let block = if field.id == 0xa0 {
                child(&group, 0xa1)?
            } else {
                field.data
            };
            let (track, prefix) = vint(block, true)?;
            if track != number {
                continue;
            }
            if block.get(prefix + 2)? & 6 != 0 {
                return None;
            } // lacing
            let timestamp = base as i64
                + i16::from_be_bytes(block.get(prefix..prefix + 2)?.try_into().ok()?) as i64;
            if first && timestamp != 0 {
                return None;
            }
            let duration = opus_duration(block.get(prefix + 3..)?)?;
            if let Some(end) = previous_end {
                if (timestamp as f64 * scale as f64 - end).abs() > scale as f64 * 1.1 {
                    return None;
                }
            }
            if padding != 0 {
                return None;
            } // padding is valid only on the final audio block
            if let Some(value) = child(&group, 0x75a2) {
                if value.first()? & 0x80 != 0 {
                    return None;
                } // negative/front discard
                let ns = integer(value)?;
                if ns > 10_000_000_000 {
                    return None;
                }
                padding = (ns * 48_000 + 500_000_000) / 1_000_000_000;
            }
            previous_end = Some(timestamp as f64 * scale as f64 + duration as f64 * 1e9 / 48_000.0);
            first = false;
            total = total.checked_add(duration)?;
        }
    }
    let count = total.checked_sub(browser_skip)?.checked_sub(padding)?;
    Some(Timing {
        skip: ((browser_skip - preskip) as f64 * RATE as f64 / 48_000.0).round() as usize,
        frames: frames(count, 48_000)?,
        native_frames: frames(total.checked_sub(preskip)?, 48_000)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn element(id: &[u8], data: &[u8]) -> Vec<u8> {
        assert!(data.len() < 127);
        [id, &[0x80 | data.len() as u8], data].concat()
    }
    fn block(time: i16) -> Vec<u8> {
        [&[0x81][..], &time.to_be_bytes(), &[0, 0xf8]].concat()
    }

    #[test]
    fn webm_trims_preskip_timestamp_rounding_and_final_discard_padding() {
        let mut private = [0u8; 19];
        private[..8].copy_from_slice(b"OpusHead");
        private[9] = 2;
        private[10..12].copy_from_slice(&312u16.to_le_bytes());
        let track = [
            element(&[0xd7], &[1]),
            element(&[0x83], &[2]),
            element(&[0x86], b"A_OPUS"),
            element(&[0x63, 0xa2], &private),
            element(&[0x56, 0xaa], &6_500_000u32.to_be_bytes()),
        ]
        .concat();
        let info = element(
            &[0x15, 0x49, 0xa9, 0x66],
            &element(&[0x2a, 0xd7, 0xb1], &1_000_000u32.to_be_bytes()),
        );
        let tracks = element(&[0x16, 0x54, 0xae, 0x6b], &element(&[0xae], &track));
        let last = [
            element(&[0xa1], &block(60)),
            element(&[0x75, 0xa2], &500_000u32.to_be_bytes()),
        ]
        .concat();
        let cluster = [
            element(&[0xe7], &[0]),
            element(&[0xa3], &block(0)),
            element(&[0xa3], &block(20)),
            element(&[0xa3], &block(40)),
            element(&[0xa0], &last),
        ]
        .concat();
        let data = [
            &[0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67, 0xff][..],
            &info,
            &tracks,
            &element(&[0x1f, 0x43, 0xb6, 0x75], &cluster),
        ]
        .concat();
        let timing = webm(&data).unwrap();
        assert_eq!(timing.skip, 22);
        assert_eq!(timing.frames, frames(3840 - 336 - 24, 48_000).unwrap());
        assert_eq!(timing.native_frames, frames(3840 - 312, 48_000).unwrap());
        let live = [&data[..data.len() - cluster.len() - 1], &[0xff], &cluster].concat();
        assert_eq!(webm(&live).unwrap().frames, timing.frames);
        for end in 0..data.len() {
            let _ = Timing::read(&data[..end]);
        }
    }

    #[test]
    fn lossless_counts_use_source_frames_instead_of_rounded_container_duration() {
        let mut format = vec![0u8; 16];
        format[..2].copy_from_slice(&1u16.to_le_bytes());
        format[2..4].copy_from_slice(&1u16.to_le_bytes());
        format[4..8].copy_from_slice(&44_100u32.to_le_bytes());
        format[12..14].copy_from_slice(&2u16.to_le_bytes());
        let mut wave = b"RIFF\0\0\0\0WAVEfmt \x10\0\0\0".to_vec();
        wave.extend(format);
        wave.extend_from_slice(b"data\x0e\0\0\0");
        wave.extend([0; 14]);
        assert_eq!(wav(&wave).unwrap().frames, 7);
        let mut data = b"fLaC\x80\0\0\x22".to_vec();
        let mut stream = [0u8; 34];
        stream[10..18].copy_from_slice(&((48_000u64 << 44) | (1 << 41) | 1_502_400).to_be_bytes());
        data.extend(stream);
        assert_eq!(
            flac(&data).unwrap().frames,
            frames(1_502_400, 48_000).unwrap()
        );
    }
    #[test]
    fn opus_packet_durations_are_bounded_and_cover_all_toc_modes() {
        assert_eq!(opus_duration(&[0xf8]), Some(960));
        assert_eq!(opus_duration(&[0xf9]), Some(1920));
        assert_eq!(opus_duration(&[0xfb, 6]), Some(5760));
        assert_eq!(opus_duration(&[0xfb, 63]), None);
        assert_eq!(opus_duration(&[]), None);
        assert_eq!(opus_duration(&[0xfb]), None);
    }
    #[test]
    fn malformed_lengths_and_unknown_codecs_do_not_guess_timing() {
        for bytes in [
            b"".as_slice(),
            b"RIFF",
            b"fLaC",
            &[0x1a, 0x45, 0xdf, 0xa3, 0xff],
        ] {
            assert!(Timing::read(bytes).is_err());
        }
        assert!(elements(&[0]).is_none());
        assert!(elements(&[0xa3, 0xff]).is_none());
    }
}
