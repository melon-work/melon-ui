// 测试用 Rust 项目 — 供 LSP e2e 测试使用
// 包含函数、结构体、trait 等，用于验证 hover/completion/diagnostics/references

struct Point {
    x: f64,
    y: f64,
}

impl Point {
    fn new(x: f64, y: f64) -> Self {
        Point { x, y }
    }

    fn distance(&self, other: &Point) -> f64 {
        let dx = self.x - other.x;
        let dy = self.y - other.y;
        (dx * dx + dy * dy).sqrt()
    }
}

trait Greet {
    fn greet(&self) -> String;
}

struct User {
    name: String,
    age: u32,
}

impl Greet for User {
    fn greet(&self) -> String {
        format!("Hello, I'm {} ({} years old)", self.name, self.age)
    }
}

fn add(a: i32, b: i32) -> i32 {
    a + b
}

fn multiply(a: i32, b: i32) -> i32 {
    a * b
}

fn main() {
    let p1 = Point::new(0.0, 0.0);
    let p2 = Point::new(3.0, 4.0);
    let dist = p1.distance(&p2);
    println!("Distance: {}", dist);

    let user = User {
        name: String::from("Alice"),
        age: 30,
    };
    println!("{}", user.greet());

    let sum = add(1, 2);
    let product = multiply(3, 4);
    println!("sum = {}, product = {}", sum, product);
}
