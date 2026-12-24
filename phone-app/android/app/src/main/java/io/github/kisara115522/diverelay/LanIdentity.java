package io.github.kisara115522.diverelay;

import java.net.URI;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.List;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import okhttp3.OkHttpClient;

/** A short-lived, connection-specific trust anchor scanned on the user's Mac. */
final class LanIdentity implements X509TrustManager {
    private final byte[] digest;
    private final String address;

    private LanIdentity(URI uri,String pin) {
        String host=uri.getHost();
        if (!"https".equals(uri.getScheme()) || host==null || !isPrivateHost(host)
                || !pin.matches("[0-9a-f]{64}")) throw new IllegalArgumentException();
        address=host;
        digest=new byte[32];
        for (int i=0;i<32;i++) digest[i]=(byte)Integer.parseInt(pin.substring(i*2,i*2+2),16);
    }
    static boolean isPrivateHost(String host) {
        String[] parts=host.split("\\.",-1);
        if (parts.length!=4) return false;
        for (String part:parts)
            if (!part.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(part)>255) return false;
        int a=Integer.parseInt(parts[0]), b=Integer.parseInt(parts[1]);
        return a==10 || (a==100 && b>=64 && b<=127) || (a==172 && b>=16 && b<=31) || (a==192 && b==168);
    }

    static OkHttpClient client(OkHttpClient base,URI uri,String pin) {
        LanIdentity tm=new LanIdentity(uri,pin);
        try {
            SSLContext context=SSLContext.getInstance("TLS");
            context.init(null,new TrustManager[]{tm},null);
            // Keep OkHttp's own hostname verifier. Trust is not shared with other sessions.
            return base.newBuilder().sslSocketFactory(context.getSocketFactory(),tm).build();
        } catch (GeneralSecurityException e) {throw new IllegalArgumentException(e);}
    }

    @Override public void checkServerTrusted(X509Certificate[] chain,String authType) throws CertificateException {
        if (chain==null || chain.length!=1) throw new CertificateException("Expected one session certificate");
        X509Certificate cert=chain[0];
        try {
            if (!MessageDigest.isEqual(digest,MessageDigest.getInstance("SHA-256").digest(cert.getEncoded())))
                throw new CertificateException("Pairing fingerprint mismatch");
            cert.checkValidity();
            cert.verify(cert.getPublicKey());
            if (cert.getBasicConstraints()>=0 || cert.getExtendedKeyUsage()==null ||
                    !cert.getExtendedKeyUsage().contains("1.3.6.1.5.5.7.3.1"))
                throw new CertificateException("Not a session server certificate");
            if (cert.getSubjectAlternativeNames()!=null)
                for (List<?> san:cert.getSubjectAlternativeNames())
                    if (Integer.valueOf(7).equals(san.get(0)) && address.equals(san.get(1))) return;
            throw new CertificateException("Incorrect Mac IP address");
        } catch (GeneralSecurityException e) {throw new CertificateException(e);}
    }

    @Override public void checkClientTrusted(X509Certificate[] chain,String type) throws CertificateException {
        throw new CertificateException("Client trust is unsupported");
    }

    @Override public X509Certificate[] getAcceptedIssuers() {return new X509Certificate[0];}
}
