use super::*;
use std::{
    fs,
    io::{BufRead, BufReader, Cursor},
    process::{Command, Stdio},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

struct Sandbox(PathBuf);
impl Sandbox {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!("loopwall-test-{}", Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
}
#[test]
fn program_preflight_uses_package_paths_without_a_session() {
    let dir = Sandbox::new();
    let example = Path::new(env!("CARGO_MANIFEST_DIR")).join("../examples/portrait.garlic.json");
    let mut project = crate::project_io::load(example.to_str().unwrap()).unwrap();
    let check = |project| {
        manage(
            &dir.0,
            "",
            Action::Check {
                project: Box::new(project),
                directory: "/sdcard/player/programs".into(),
            },
            |_| {},
        )
    };
    let summary = check(project.clone()).unwrap();
    assert!(summary["count"].as_u64().unwrap() > 1);
    assert!(summary["bytes"].as_u64().unwrap() > 0);
    assert!(summary["warnings"].is_array());
    for asset in &mut project.assets {
        asset.source = dir.0.join("missing.png").to_string_lossy().into_owned();
    }
    assert!(check(project).is_err());
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn program_paths_are_relative_and_scoped() {
    for good in ["media/01/时钟/index.html", "media/02/.font", "index.smil"] {
        assert!(package::valid_path(good));
    }
    for bad in [
        "",
        "index.xml",
        "/index.smil",
        "media/../test",
        "media/./file",
        "media/C:/file",
        "media//file",
        "media/a\\b",
        "media/a\nb",
        ".files.json",
    ] {
        assert!(!package::valid_path(bad));
    }
}

#[test]
fn messages_are_bounded_and_authenticated_operations_are_typed() {
    let mut buffer = Vec::new();
    transport::send(&mut buffer, &json!({"ok":true,"name":"试播"})).unwrap();
    assert_eq!(
        transport::receive(&mut Cursor::new(&buffer)).unwrap()["name"],
        "试播"
    );
    assert!(transport::receive(&mut Cursor::new(u32::MAX.to_be_bytes())).is_err());
    assert!(transport::receive(&mut Cursor::new(&buffer[..5])).is_err());
    assert!(serde_json::from_value::<Action>(json!({"op":"shell"})).is_err());
    assert!(serde_json::from_value::<Action>(json!({"op":"remove","id":"id"})).is_err());
    assert!(serde_json::from_value::<Action>(json!({"op":"setPassword","password":null})).is_err());
    assert!(serde_json::from_value::<Action>(json!({"op":"setPassword"})).is_err());
    assert!(serde_json::from_value::<Action>(json!({"op":"disablePassword"})).is_ok());
    assert!(serde_json::from_value::<Action>(json!({"op":"cancelReturn"})).is_ok());
    assert!(matches!(
        serde_json::from_value::<Action>(json!({"op":"preview"})).unwrap(),
        Action::Preview {
            config: None,
            thumbnail: false
        }
    ));
    assert!(matches!(
        serde_json::from_value::<Action>(
            json!({"op":"preview","config":{"address":"127.0.0.1:5555"}})
        )
        .unwrap(),
        Action::Preview {
            config: Some(_),
            thumbnail: false
        }
    ));
    assert!(
        serde_json::from_value::<Action>(json!({"op":"preview","command":"screencap"})).is_err()
    );
    assert!(transport::endpoint("0.0.0.0:19876").is_err());
    assert!(transport::endpoint("https://device").is_err());
    assert!(transport::endpoint("127.0.0.1:19876").is_ok());
}

#[test]
fn password_is_bound_to_device_and_not_stored_as_plaintext() {
    assert!(Access::by_password("a".repeat(64), "短密码".into()).is_err());
    let phrase = "fixture-credential-123";
    let one = Access::by_password("a".repeat(64), phrase.into()).unwrap();
    let two = Access::by_password("b".repeat(64), phrase.into()).unwrap();
    assert_ne!(one.digest(), two.digest());
    assert_ne!(one.token.as_str(), phrase);
    assert!(transport::valid_hex(&one.digest()));
}

#[test]
#[cfg(windows)]
fn temporary_login_keeps_primary_and_persistent_pin() {
    let dir = Sandbox::new();
    let endpoint = transport::endpoint("127.0.0.1:19876").unwrap();
    let primary = Access::new("a".repeat(64), "b".repeat(64), false);
    let operator = Access::new(primary.fingerprint.clone(), "c".repeat(64), true);
    assert!(vault::store(&dir.0, endpoint, &primary, true).unwrap());
    assert!(!vault::store(&dir.0, endpoint, &operator, true).unwrap());
    assert!(vault::get(&dir.0, endpoint).unwrap().password);
    vault::forget(&dir.0, endpoint, false).unwrap();
    assert!(!vault::get(&dir.0, endpoint).unwrap().password);
    assert!(vault::check_pin(&dir.0, endpoint, &"f".repeat(64)).is_err());
    let bytes = fs::read(
        fs::read_dir(&dir.0)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path(),
    )
    .unwrap();
    assert!(!bytes.windows(64).any(|w| w == primary.token.as_bytes()));
    vault::forget(&dir.0, endpoint, true).unwrap();
    assert!(vault::addresses(&dir.0).is_empty());
}

#[test]
#[ignore = "needs LOOPWALL_TEST_CLASSPATH containing the Kotlin loopback fixture"]
fn kotlin_library_roundtrip() {
    let classpath = std::env::var("LOOPWALL_TEST_CLASSPATH").unwrap();
    let mut host = Command::new("java")
        .args([
            "-cp",
            &classpath,
            "com.sagiadinos.garlic.player.java.LibraryIntegration",
        ])
        .stdout(Stdio::piped())
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    let mut line = String::new();
    BufReader::new(host.stdout.take().unwrap())
        .read_line(&mut line)
        .unwrap();
    let (port, code) = line
        .trim()
        .split_once(' ')
        .expect("start local Kotlin fixture");
    let address = format!("127.0.0.1:{port}");
    let dir = Sandbox::new();
    let session = |action| manage(&dir.0, &address, action, |_| {});
    let pin = session(Action::Probe).unwrap()["fingerprint"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(session(Action::Pair {
        fingerprint: "0".repeat(64),
        code: code.into()
    })
    .is_err());
    let initial = session(Action::Pair {
        fingerprint: pin.clone(),
        code: code.into(),
    })
    .unwrap();
    let original = initial["library"]["programs"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(initial["library"]["primary"] == true);
    assert_eq!(initial["library"]["previewSupported"], true);
    let primary_preview = session(Action::Preview {
        config: None,
        thumbnail: false,
    })
    .unwrap();
    assert_eq!(primary_preview["preview"]["width"], 6);
    assert_eq!(primary_preview["preview"]["height"], 4);
    assert_eq!(primary_preview["preview"]["video"]["positionMs"], 2500);
    assert!(primary_preview["preview"]["dataUrl"]
        .as_str()
        .unwrap()
        .starts_with("data:image/jpeg;base64,/9j/"));
    let password = Uuid::new_v4().to_string();
    session(Action::SetPassword {
        password: password.clone(),
    })
    .unwrap();
    let operator = session(Action::Login {
        fingerprint: pin,
        password,
        remember: false,
    })
    .unwrap();
    assert!(operator["library"]["primary"] == false);
    std::thread::sleep(Duration::from_millis(1100));
    let operator_preview = session(Action::Preview {
        config: None,
        thumbnail: true,
    })
    .unwrap();
    assert_eq!(operator_preview["preview"]["state"], "showing");
    assert_eq!(operator_preview["preview"]["missingLayers"], 0);
    assert!(session(Action::Invite).is_err());
    assert!(session(Action::DisablePassword).is_err());
    session(Action::Forget { permanent: false }).unwrap();
    let disabled = session(Action::DisablePassword).unwrap();
    assert_eq!(disabled["library"]["passwordEnabled"], false);

    let examples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../examples");
    let project =
        crate::project_io::load(examples.join("portrait.garlic.json").to_str().unwrap()).unwrap();
    let upload = || {
        session(Action::Upload {
            project: Box::new(project.clone()),
        })
        .unwrap()["uploaded"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let first = upload();
    let second = upload();
    assert_ne!(first, second);
    let reply = session(Action::Files { id: first.clone() }).unwrap();
    let files = reply["files"].as_array().unwrap();
    assert_eq!(files.len(), 6);
    for value in files {
        let item: package::Item = serde_json::from_value(value.clone()).unwrap();
        let destination = dir.0.join(Path::new(&item.path).file_name().unwrap());
        session(Action::Download {
            id: first.clone(),
            item,
            destination,
        })
        .unwrap();
    }
    let document = fs::read_to_string(dir.0.join("index.smil")).unwrap();
    assert!(document.contains(&format!("/{first}/media/")));
    assert!(!document.contains("manager-demo"));
    assert!(!document.contains("garlic.json"));
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64;
    let result = session(Action::Play {
        id: first.clone(),
        until: now + 3000,
    })
    .unwrap();
    assert_eq!(result["library"]["returnAt"], now + 3000);
    for id in [&original, &first] {
        assert!(session(Action::Remove {
            id: id.clone(),
            purge: true
        })
        .is_err());
    }
    session(Action::Remove {
        id: second.clone(),
        purge: false,
    })
    .unwrap();
    session(Action::Restore { id: second.clone() }).unwrap();
    let mut restored = false;
    for _ in 0..30 {
        std::thread::sleep(Duration::from_millis(200));
        let data = session(Action::List).unwrap();
        if data["library"]["returnAt"] == 0 {
            assert!(data["library"]["programs"]
                .as_array()
                .unwrap()
                .iter()
                .any(|p| p["id"] == original && p["current"] == true));
            restored = true;
            break;
        }
    }
    assert!(restored, "device must restore independently");
    session(Action::Remove {
        id: first,
        purge: true,
    })
    .unwrap();
    let result = session(Action::Remove {
        id: second,
        purge: true,
    })
    .unwrap();
    assert_eq!(result["library"]["programs"].as_array().unwrap().len(), 1);
    drop(host.stdin.take());
    assert!(host.wait().unwrap().success());
}
