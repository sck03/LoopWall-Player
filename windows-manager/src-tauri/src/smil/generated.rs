//! Recover only the playback semantics emitted by our compiler. Every candidate
//! must reproduce the complete document before the visual editor can modify it.
use super::{attr, compile_project, escape, parse_date, parse_time};
use crate::model::{Project, Region, Schedule};
use chrono::{Datelike, Days, NaiveDate, NaiveTime};
use roxmltree::{Document, Node};

const LEGACY_NS: &str = "urn:garlic-windows-manager:project:1";

pub(super) fn recover(doc: &Document<'_>, summary: &Project) -> Option<Project> {
    let par = doc.descendants().find(|n| n.has_tag_name("par"))?;
    let mut containers = par.children().filter(Node::is_element);
    let mut project = summary.clone();
    for (ri, region) in project.regions.iter_mut().enumerate() {
        recover_region(ri, region, containers.next()?)?;
    }
    if containers.next().is_some() {
        return None;
    }

    let mut expected = compile_project(&project).ok()?.xml;
    // Recognize the exact legacy envelope, but never apply local paths, device
    // settings or stale timing from the embedded JSON.
    if let Some(old) = doc
        .descendants()
        .find(|n| n.has_tag_name((LEGACY_NS, "project")))
    {
        let json = old.text()?;
        // Project uses serde defaults and ignores unknown fields. Require the
        // canonical v1 serialization so incomplete or extended metadata stays
        // intact in preserve mode, even if the playback subtree looks familiar.
        let legacy = serde_json::from_str::<Project>(json).ok()?;
        if legacy.version != 1 || serde_json::to_string(&legacy).ok()? != json {
            return None;
        }
        let pos = expected.find("    <layout>")?;
        expected.insert_str(
            pos,
            &format!(
                "    <metadata><gm:project xmlns:gm=\"{LEGACY_NS}\">{}</gm:project></metadata>\n",
                escape(json)
            ),
        );
    }
    (expected.trim() == doc.input_text().replace("\r\n", "\n").trim()).then_some(project)
}

fn recover_region(ri: usize, region: &mut Region, container: Node<'_, '_>) -> Option<()> {
    let calendar = container.has_tag_name("excl");
    if calendar {
        if attr(container, "id")? != format!("calendar_{ri}") {
            return None;
        }
        let fallback = format!("fallback_{ri}");
        if let Some(seq) = container
            .descendants()
            .find(|n| attr(*n, "id") == Some(&fallback))
        {
            region.repeat = attr(seq, "repeatCount")?.into();
        }
    } else if container.has_tag_name("seq") && attr(container, "id")? == format!("playlist_{ri}") {
        region.repeat = attr(container, "repeatCount")?.into();
    } else {
        return None;
    }

    // Calendar output is priority-ordered, then followed by the default list.
    // The media ID retains its original index in the editor.
    let mut media = container
        .descendants()
        .filter(|n| n.is_element() && matches!(n.tag_name().name(), "img" | "video" | "ref"));
    let prefix = format!("media_{ri}_");
    let count = region.items.len();
    let mut ordered = Vec::with_capacity(count);
    for (position, mut item) in region.items.drain(..).enumerate() {
        let node = media.next()?;
        let index: usize = attr(node, "id")?.strip_prefix(&prefix)?.parse().ok()?;
        if node.has_tag_name("video") && attr(node, "dur").is_none() {
            item.duration.clear();
        }
        if calendar {
            let parent = node.parent_element()?;
            if attr(parent, "id").is_none() {
                let window = parent.parent_element()?;
                if attr(window, "id")? != format!("window_{ri}_{index}") {
                    return None;
                }
                item.schedule = Some(recover_schedule(
                    window,
                    (count - position).try_into().ok()?,
                )?);
            }
        }
        ordered.push((index, item));
    }
    if media.next().is_some() {
        return None;
    }
    ordered.sort_by_key(|(index, _)| *index);
    region.items = ordered.into_iter().map(|(_, item)| item).collect();
    Some(())
}

struct Trigger {
    first: NaiveDate,
    time: NaiveTime,
    last: Option<NaiveDate>,
}

fn trigger(value: &str) -> Option<Trigger> {
    let body = value.strip_prefix("wallclock(")?.strip_suffix(')')?;
    let (when, repeats) = if let Some(weekly) = body.strip_prefix('R') {
        let (count, date) = weekly.strip_suffix("/P7D")?.split_once('/')?;
        (
            date,
            if count.is_empty() {
                None
            } else {
                Some(count.parse::<u64>().ok()?)
            },
        )
    } else {
        (body, Some(0))
    };
    let (date, time) = when.strip_suffix(":00")?.split_once('T')?;
    let first = parse_date(date, "").ok()?;
    let time = parse_time(time, "").ok()?;
    let last = match repeats {
        Some(n) => Some(first.checked_add_days(Days::new(n.checked_mul(7)?))?),
        None => None,
    };
    Some(Trigger { first, time, last })
}

fn recover_schedule(window: Node<'_, '_>, priority: i32) -> Option<Schedule> {
    // Use the first and last actual starts as equivalent date bounds, including
    // for overnight windows whose final end falls on the following day.
    let mut begins = attr(window, "begin")?.split(';');
    let start = trigger(begins.next()?)?;
    let mut first = start.first;
    let mut last = start.last;
    let mut weekdays = vec![first.weekday().number_from_monday()];
    for value in begins {
        if weekdays.len() == 7 {
            return None;
        }
        let next = trigger(value)?;
        first = first.min(next.first);
        last = last.max(next.last);
        weekdays.push(next.first.weekday().number_from_monday());
    }
    let end = trigger(attr(window, "end")?.split(';').next()?)?;
    // Recompilation checks all paired start/end dates and repeat counts.
    Some(Schedule {
        start_date: first.to_string(),
        end_date: last.map(|d| d.to_string()).unwrap_or_default(),
        weekdays,
        start_time: start.time.format("%H:%M").to_string(),
        end_time: end.time.format("%H:%M").to_string(),
        priority,
    })
}
