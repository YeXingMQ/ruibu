package app.mindnote;

/** Uses only the JDK and synthetic notifications. */
public final class PaymentParserTest {
    static void expect(String pkg, String title, String body, String direction, long cents) {
        PaymentParser result = PaymentParser.parse(pkg, title, body);
        if (direction == null ? result != null :
            result == null || !result.kind.equals(direction) || result.cents != cents
            || !(PaymentParser.WX.equals(pkg) ? "微信" : "支付宝").equals(result.source))
            throw new AssertionError(title + "\n" + body);
    }

    public static void main(String[] args) {
        String wx = PaymentParser.WX, ali = PaymentParser.ALI;
        expect(wx, "微信支付", "支付成功 ￥12.30", "out", 1230);
        expect(wx, "微信收款助手", "微信收款到账 1,020.5 元", "in", 102050);
        expect(wx, "微信", "微信支付：您已向食堂付款3元", "out", 300);
        expect(ali, "支付宝", "支付宝成功收款0.01元", "in", 1);
        expect(ali, "支付宝", "支付宝到账25.90元", "in", 2590);
        expect(wx, "微信支付", "支付成功 ¥3.00，时间 2026-12-13", "out", 300);
        expect(ali, "付款成功", "向商家付款 ¥100.00", "out", 10000);
        expect(ali, "支付宝", "花呗已支付 9.99 元", "out", 999);
        expect("org.example", "支付成功", "¥50.00", null, 0);
        expect(wx, "群聊", "支付成功 ¥10.00", null, 0);
        expect(wx, "微信", "聊天用户：收款到账 6.00 元", null, 0);
        expect(wx, "微信支付", "消费成功", null, 0);
        expect(ali, "支付宝", "验证码123456，您已支付9.00元", null, 0);
        expect(ali, "支付宝", "收款成功 0元", null, 0);
        expect(ali, "支付宝", "支付成功 7.001元", null, 0);
        expect(ali, "支付宝", "支付成功 -5元", null, 0);
        expect(ali, "支付宝", "支付成功，已退款12元", null, 0);
        expect(ali, "支付宝", "您的订单待付款 20元", null, 0);
        expect(ali, "支付宝", "付款成功￥15.00 余额￥32.00", null, 0);
        expect(ali, "支付宝", "已付款，收款到账30元", null, 0);
        expect(ali, "支付宝", "好友发来红包1元", null, 0);
        System.out.println("Payment parser passed");
    }
}
