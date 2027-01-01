// Only ask the installed app to quit. Never force-quit it or target another copy by bundle ID.
import AppKit
import Darwin

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(1)
}

guard CommandLine.arguments.count == 4 else { fail("Expected action, installed path and staged path") }
let action = CommandLine.arguments[1]
let target = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
let staged = URL(fileURLWithPath: CommandLine.arguments[3], isDirectory: true)
let identifier = "com.deepseek.harness"
guard [target, staged].allSatisfy({ url in
    guard let path = realpath(url.path, nil) else { return false }
    defer { free(path) }
    guard String(cString: path) == url.path,
          let data = try? Data(contentsOf: url.appendingPathComponent("Contents/Info.plist")),
          let plist = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any]
    else { return false }
    return plist["CFBundleIdentifier"] as? String == identifier
}) else { fail("Not two Harness bundles") }

func occupants() -> [NSRunningApplication] {
    NSRunningApplication.runningApplications(withBundleIdentifier: identifier).filter {
        $0.bundleURL?.standardizedFileURL.path == target.path && !$0.isTerminated
    }
}

if action == "quit" {
    let apps = occupants()
    for app in apps where !app.terminate() { fail("Quit request declined. Nothing installed.") }
    let deadline = Date().addingTimeInterval(90)
    while !occupants().isEmpty {
        if Date() > deadline { fail("Harness is still open. Nothing installed.") }
        RunLoop.current.run(until: Date().addingTimeInterval(0.25))
    }
    print(apps.isEmpty ? "closed" : "quit")
} else if action == "exchange" {
    if !occupants().isEmpty { fail("Harness reopened. Refusing to exchange running bundles.") }
    if renamex_np(target.path, staged.path, UInt32(RENAME_SWAP)) != 0 {
        fail("Cannot exchange bundles atomically: " + String(cString: strerror(errno)))
    }
} else {
    fail("Unknown update action")
}
