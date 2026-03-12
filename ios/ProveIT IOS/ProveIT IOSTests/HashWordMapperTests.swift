import XCTest
@testable import ProveIT_IOS

final class HashWordMapperTests: XCTestCase {

    // MARK: - threeWordCode

    func testThreeWordCodeReturnsDotSeparatedWords() {
        let hash = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2"
        let code = HashWordMapper.threeWordCode(from: hash)
        let parts = code.split(separator: "·")
        XCTAssertEqual(parts.count, 3, "Code should have exactly 3 words separated by ·")
        for word in parts {
            XCTAssertFalse(word.isEmpty, "Each word should be non-empty")
        }
    }

    func testDeterminism() {
        let hash = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef"
        XCTAssertEqual(
            HashWordMapper.threeWordCode(from: hash),
            HashWordMapper.threeWordCode(from: hash),
            "Same hash must always produce the same code"
        )
    }

    func testDifferentHashesProduceDifferentCodes() {
        let hash1 = String(repeating: "0", count: 64)
        let hash2 = String(repeating: "f", count: 64)
        XCTAssertNotEqual(
            HashWordMapper.threeWordCode(from: hash1),
            HashWordMapper.threeWordCode(from: hash2),
            "Different hashes should produce different codes"
        )
    }

    func testOnlyFirstSixBytesUsed() {
        let prefix = "a1b2c3d4e5f6"
        let hash1 = prefix + String(repeating: "0", count: 52)
        let hash2 = prefix + String(repeating: "f", count: 52)
        XCTAssertEqual(
            HashWordMapper.threeWordCode(from: hash1),
            HashWordMapper.threeWordCode(from: hash2),
            "Only first 6 bytes (12 hex chars) should matter"
        )
    }

    // MARK: - threeWords

    func testThreeWordsReturnsThreeStrings() {
        let hash = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2"
        let words = HashWordMapper.threeWords(from: hash)
        XCTAssertEqual(words.count, 3)
    }

    func testEmptyHashReturnsErrorWords() {
        let words = HashWordMapper.threeWords(from: "")
        XCTAssertEqual(words, ["unknown", "hash", "error"])
    }

    func testShortHashReturnsErrorWords() {
        let words = HashWordMapper.threeWords(from: "abcd")
        XCTAssertEqual(words, ["unknown", "hash", "error"])
    }

    func testAllZeroHash() {
        let hash = String(repeating: "0", count: 64)
        let words = HashWordMapper.threeWords(from: hash)
        XCTAssertEqual(words.count, 3)
        // 0 index into wordList should all be the same word
        XCTAssertEqual(words[0], words[1])
        XCTAssertEqual(words[1], words[2])
    }

    func testUppercaseHexProducesSameResult() {
        let lower = "a1b2c3d4e5f6" + String(repeating: "0", count: 52)
        let upper = "A1B2C3D4E5F6" + String(repeating: "0", count: 52)
        XCTAssertEqual(
            HashWordMapper.threeWords(from: lower),
            HashWordMapper.threeWords(from: upper),
            "Hex case should not matter"
        )
    }

    func testWordListContainsExpectedWords() {
        XCTAssertTrue(HashWordMapper.wordList.contains("ocean"))
        XCTAssertTrue(HashWordMapper.wordList.contains("river"))
        XCTAssertTrue(HashWordMapper.wordList.count > 2000, "Word list should have > 2000 words")
    }
}
