import XCTest

final class OfflineNoteTests: XCTestCase {
    @MainActor
    func testNoteSurvivesRelaunch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()

        let create = app.webViews.staticTexts["点击新建笔记"]
        XCTAssertTrue(create.waitForExistence(timeout: 20))
        create.tap()

        let back = app.webViews.buttons["返回笔记列表"]
        XCTAssertTrue(back.waitForExistence(timeout: 15), app.debugDescription)
        let editor = app.webViews.descendants(matching: .any).matching(identifier: "笔记正文").firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 15), app.debugDescription)
        editor.tap()
        let text = "RUIBU offline note " + String(UUID().uuidString.prefix(8))
        editor.typeText(text)

        back.tap()
        let note = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
        XCTAssertTrue(note.waitForExistence(timeout: 10))

        app.terminate()
        app.launch()
        XCTAssertTrue(note.waitForExistence(timeout: 20))
    }
}
