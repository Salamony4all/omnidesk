package io.github.kisara115522.diverelay;

/** Checks that a Phone Remote QR payload yields both the PC address and the pairing secret. */
public final class PairingParseCheck {
    public static void main(String[] args) {
        if (args.length != 1) {
            throw new IllegalArgumentException("usage: PairingParseCheck <pairing-url>");
        }
        OmniPairing.Input parsed = OmniPairing.parse(args[0]);
        if (parsed == null) throw new AssertionError("parser returned null");
        if (parsed.base == null || parsed.base.isEmpty()) {
            throw new AssertionError("QR did not carry the PC address");
        }
        if (parsed.code == null || parsed.code.isEmpty()) {
            throw new AssertionError("QR did not carry a pairing code");
        }
        if (parsed.code.matches("\\d{6}")) {
            throw new AssertionError("parser used the 6-digit code instead of the QR pairing token");
        }
        System.out.println("base=" + parsed.base);
        System.out.println("codeKind=pair-token");
        System.out.println("codeLen=" + parsed.code.length());
        System.out.println("lan=" + (parsed.lan == null ? "" : parsed.lan));
        System.out.println("tunnel=" + (parsed.tunnel == null ? "" : parsed.tunnel));
    }
}
