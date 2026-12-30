//! The web UI mock cannot detect a missing Tauri command capability. Check
//! the real handler list against both layers of the desktop ACL.
use std::collections::BTreeSet;

#[test]
fn local_editor_permissions_match_registered_commands() {
    let capabilities: serde_json::Value =
        serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
    assert_eq!(capabilities["local"], true);
    assert_eq!(capabilities["windows"], serde_json::json!(["main"]));
    assert!(capabilities.get("remote").is_none());

    let allowed: BTreeSet<_> = capabilities["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|value| value.as_str()?.strip_prefix("allow-"))
        .map(|permission| permission.replace('-', "_"))
        .collect();
    let declared: BTreeSet<_> = include_str!("../build.rs")
        .split_once(".commands(&[")
        .unwrap()
        .1
        .split(']')
        .next()
        .unwrap()
        .split(',')
        .map(|name| name.trim().trim_matches('"').to_owned())
        .filter(|name| !name.is_empty())
        .collect();
    let handlers: BTreeSet<_> = include_str!("../src/lib.rs")
        .split_once("tauri::generate_handler![")
        .unwrap()
        .1
        .split(']')
        .next()
        .unwrap()
        .split(',')
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .collect();

    assert!(!handlers.is_empty());
    assert_eq!(handlers, declared, "update the build.rs command manifest");
    assert_eq!(handlers, allowed, "update the local main.json permissions");
}
