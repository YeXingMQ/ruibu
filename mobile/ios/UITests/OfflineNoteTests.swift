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

        let editor = app.webViews.textViews.firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 10))
        editor.tap()
        let text = "RUIBU offline note " + String(UUID().uuidString.prefix(8))
        editor.typeText(text)

        let back = app.webViews.buttons["返回笔记列表"]
        XCTAssertTrue(back.exists)
        back.tap()
        let note = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
        XCTAssertTrue(note.waitForExistence(timeout: 10))

        app.terminate()
        app.launch()
        XCTAssertTrue(note.waitForExistence(timeout: 20))
    }
}
