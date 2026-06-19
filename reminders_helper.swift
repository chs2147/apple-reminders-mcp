import Foundation
import EventKit

let store = EKEventStore()
let sem = DispatchSemaphore(value: 0)
var granted = false

store.requestFullAccessToReminders { access, _ in
    granted = access
    sem.signal()
}
sem.wait()

guard granted else {
    fputs("ERROR:권한_없음\n", stderr)
    exit(1)
}

let args = CommandLine.arguments

func sanitize(_ s: String) -> String {
    return s.replacingOccurrences(of: "\t", with: " ")
             .replacingOccurrences(of: "\n", with: " ")
             .replacingOccurrences(of: "\r", with: " ")
}

func formatDate(_ d: Date?) -> String {
    guard let d = d else { return "" }
    let fmt = DateFormatter()
    fmt.dateStyle = .medium
    fmt.timeStyle = .short
    fmt.locale = Locale(identifier: "ko_KR")
    return fmt.string(from: d)
}

func priorityLabel(_ p: Int) -> String {
    switch p {
    case 1...4: return "높음"
    case 5: return "보통"
    case 6...9: return "낮음"
    default: return ""
    }
}

// 출력 형식 (탭 구분): list\tname\tcompleted\tdue_date\tnotes\tpriority\tcompleted_date
func printReminder(_ calTitle: String, _ r: EKReminder) {
    let list = sanitize(calTitle)
    let name = sanitize(r.title ?? "")
    let completed = r.isCompleted ? "true" : "false"
    let dueDate: String
    if let dc = r.dueDateComponents, let d = Calendar.current.date(from: dc) {
        dueDate = formatDate(d)
    } else if let alarm = r.alarms?.first {
        dueDate = formatDate(alarm.absoluteDate)
    } else {
        dueDate = ""
    }
    let notes = sanitize(r.notes ?? "")
    let priority = priorityLabel(r.priority)
    let completedDate = formatDate(r.completionDate)
    print("\(list)\t\(name)\t\(completed)\t\(dueDate)\t\(notes)\t\(priority)\t\(completedDate)")
}

let command = args.count > 1 ? args[1] : "lists"

if command == "lists" {
    let calendars = store.calendars(for: .reminder)
    for cal in calendars {
        let pred = store.predicateForReminders(in: [cal])
        let listSem = DispatchSemaphore(value: 0)
        var reminders: [EKReminder] = []
        store.fetchReminders(matching: pred) { items in
            reminders = items ?? []
            listSem.signal()
        }
        listSem.wait()
        let total = reminders.count
        let completed = reminders.filter { $0.isCompleted }.count
        let incomplete = total - completed
        print("\(sanitize(cal.title))\t\(total)\t\(incomplete)\t\(completed)")
    }

} else if command == "get" {
    let listName: String? = (args.count > 2 && args[2] != "__ALL__") ? args[2] : nil
    let filter = args.count > 3 ? args[3] : "incomplete"

    let calendars = store.calendars(for: .reminder)
    let targetCals = listName != nil
        ? calendars.filter { $0.title == listName! }
        : calendars

    if let ln = listName, targetCals.isEmpty {
        fputs("ERROR:목록_없음:\(ln)\n", stderr)
        exit(1)
    }

    for cal in targetCals {
        let pred: NSPredicate
        if filter == "completed" {
            pred = store.predicateForCompletedReminders(withCompletionDateStarting: nil, ending: nil, calendars: [cal])
        } else if filter == "incomplete" {
            pred = store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: [cal])
        } else {
            pred = store.predicateForReminders(in: [cal])
        }

        let fetchSem = DispatchSemaphore(value: 0)
        var reminders: [EKReminder] = []
        store.fetchReminders(matching: pred) { items in
            reminders = items ?? []
            fetchSem.signal()
        }
        fetchSem.wait()

        for r in reminders {
            printReminder(cal.title, r)
        }
    }

} else if command == "search" {
    let keyword = args.count > 2 ? args[2].lowercased() : ""
    let calendars = store.calendars(for: .reminder)

    for cal in calendars {
        let pred = store.predicateForReminders(in: [cal])
        let fetchSem = DispatchSemaphore(value: 0)
        var reminders: [EKReminder] = []
        store.fetchReminders(matching: pred) { items in
            reminders = items ?? []
            fetchSem.signal()
        }
        fetchSem.wait()

        for r in reminders {
            let titleMatch = (r.title ?? "").lowercased().contains(keyword)
            let notesMatch = (r.notes ?? "").lowercased().contains(keyword)
            guard titleMatch || notesMatch else { continue }
            printReminder(cal.title, r)
        }
    }
}
