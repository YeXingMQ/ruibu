package app.mindnote;

import java.math.BigDecimal;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Strictly recognize one unambiguous CNY payment. Never retain the message or payee. */
final class PaymentParser {
    static final String WX = "com.tencent.mm";
    static final String ALI = "com.eg.android.AlipayGphone";
    private static final Pattern COMMON = Pattern.compile(
            "(?:支付成功|付款成功|支付凭证|收款到账|收款成功|收款通知|收款到账提醒)(?:通知)?");
    private static final Pattern BLOCK = Pattern.compile(
            "失败|未成功|未支付|待付款|待支付|待收款|待确认|处理中|验证码|付款码|退款|退回|撤销|取消|关闭|过期|优惠|抽奖|红包|转账|还款|理财|提现|充值|[?？]|(?<![0-9])[-−][￥¥]?[0-9]");
    private static final Pattern IN = Pattern.compile(
            "支付宝到账|微信支付到账|收款到账|收款成功|收钱到账|成功收款|成功收钱|已收款|收到了?付款|收款入账|扫码收款|收款[￥¥]");
    private static final Pattern OUT = Pattern.compile(
            "支付成功|付款成功|消费成功|成功支付|成功付款|已支付|已付款|已向[^。；，]{1,36}付款|支付凭证");
    private static final String VALUE = "(?:[1-9]\\d{0,2}(?:,\\d{3}){1,2}|\\d{1,9})(?:\\.\\d{1,2})?";
    private static final Pattern AMOUNT = Pattern.compile(
            "(?:[￥¥](" + VALUE + ")(?:元)?|(?<![\\d.,])(" + VALUE + ")元)(?![\\d.,])");

    final String source;
    final String kind;
    final long cents;

    private PaymentParser(String source, String kind, long cents) {
        this.source = source;
        this.kind = kind;
        this.cents = cents;
    }

    static boolean supported(String pkg) {
        return WX.equals(pkg) || ALI.equals(pkg);
    }

    static PaymentParser parse(String pkg, String title, String body) {
        if (!supported(pkg) || title.length() > 64 || body.length() > 512) return null;
        boolean wechat = WX.equals(pkg);
        title = title.trim();
        body = body.replaceAll("[\\s\\u00a0\\u3000]+", "");
        // An ordinary chat can contain identical text. Require a payment-related sender.
        boolean sender = COMMON.matcher(title).matches() || (wechat
                ? title.matches("微信支付(?:凭证|助手)?|微信收款(?:助手|商业版)?|微信支付收款助手")
                    || title.equals("微信") && body.matches("^(?:微信支付|微信收款助手)[:：].+")
                : title.matches("支付宝(?:支付成功|收款|收钱码|收钱到账|到账提醒|支付通知)?|收钱码|收钱到账通知"));
        if (!sender) return null;
        String message = title + " " + body;
        if (BLOCK.matcher(message).find()) return null;
        boolean income = IN.matcher(message).find(), expense = OUT.matcher(message).find();
        if (income == expense) return null;
        Matcher amount = AMOUNT.matcher(message);
        if (!amount.find()) return null;
        String value = amount.group(1) != null ? amount.group(1) : amount.group(2);
        if (amount.find()) return null;
        long cents = new BigDecimal(value.replace(",", "")).movePointRight(2).longValueExact();
        if (cents <= 0 || cents > 99999999999L) return null;
        return new PaymentParser(wechat ? "微信" : "支付宝", income ? "in" : "out", cents);
    }
}
