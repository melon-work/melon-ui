//! e2e fixture：阶段 9 测试运行器最小 Rust 工程（cargo-test runner）。
//! 用例契约（e2e/phase9-tests.spec.ts 真实模式断言锚点，勿随意改动行号）：
//!   `tests::it_works` → passed；`tests::buggy` → failed，panic 位置固定 `src/lib.rs:9:9`

#[cfg(test)]
mod tests {
    #[test]
    fn buggy() {
        assert!(false, "e2e fixture: intentional failure");
    }

    #[test]
    fn it_works() {
        assert_eq!(2 + 2, 4);
    }
}
