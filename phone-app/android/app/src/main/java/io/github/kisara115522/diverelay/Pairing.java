package io.github.kisara115522.diverelay;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.UUID;
import org.json.JSONObject;

final class Pairing {
    private final SharedPreferences store;
    private final String alias;
    private String token;
    private final boolean enrolling;
    private boolean committed;
    final String origin, pin;
    final URI uri;

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("pairedMac",Context.MODE_PRIVATE); }
    static String saved(Context c) {return prefs(c).getString("origin","");}
    static KeyStore keys() throws Exception {
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);return ks;
    }
    static void discard(String alias) {
        if(alias==null || !alias.startsWith("skydive.mobile."))return;
        try {keys().deleteEntry(alias);} catch (Exception ignored) {}
    }
    static void forget(Context c) {
        String old=prefs(c).getString("alias",null);
        prefs(c).edit().clear().apply();
        discard(old);
    }
    Pairing(Context c,String raw) {
        store=prefs(c);
        enrolling=raw!=null;
        uri=URI.create(enrolling?raw.trim():saved(c));
        String scheme=uri.getScheme(), host=uri.getHost();
        if(host==null || uri.getUserInfo()!=null || uri.getRawQuery()!=null
            || !(uri.getRawPath().isEmpty()||uri.getRawPath().equals("/"))
            || uri.getPort()<1024 || uri.getPort()>65535
            || !("https".equals(scheme) || ("http".equals(scheme) && "127.0.0.1".equals(host))))
            throw new IllegalArgumentException();
        origin=scheme+"://"+uri.getRawAuthority();
        if (enrolling) {
            String fragment=uri.getRawFragment();
            if(fragment==null || !fragment.matches("[A-Za-z0-9_-]{32}(?:\\.[a-f0-9]{64})?"))
                throw new IllegalArgumentException();
            token=fragment.substring(0,32);
            pin=fragment.length()>32?fragment.substring(33):"";
            alias="skydive.mobile."+UUID.randomUUID();
        } else {
            alias=store.getString("alias",null);
            pin=store.getString("pin","");
            if(alias==null)throw new IllegalArgumentException();
        }
        if (!pin.isEmpty() && (!"https".equals(scheme) || !LanIdentity.isPrivateHost(host)
                || !origin.equals("https://"+host+":"+uri.getPort()) || !pin.matches("[a-f0-9]{64}")))
            throw new IllegalArgumentException();
        if (directAddress() && pin.isEmpty()) throw new IllegalArgumentException();
    }

    private boolean directAddress() {
        return uri.getHost().startsWith("100.") && LanIdentity.isPrivateHost(uri.getHost());
    }

    boolean headscale() {return !pin.isEmpty() && directAddress();}

    boolean matchesSavedDevice(){
        return !enrolling && origin.equals(store.getString("origin","")) &&
            alias.equals(store.getString("alias","")) && pin.isEmpty();
    }

    static String b64(byte[] b){return Base64.encodeToString(b,Base64.NO_WRAP);}
    synchronized String hello() throws Exception {
        if(enrolling) {
            KeyPairGenerator gen=KeyPairGenerator.getInstance("EC","AndroidKeyStore");
            gen.initialize(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256).build());
            gen.generateKeyPair();
        }
        var point=((ECPublicKey)keys().getCertificate(alias).getPublicKey()).getW();
        byte[] raw=new byte[65];raw[0]=4;
        int end=33;
        for(var value:new java.math.BigInteger[]{point.getAffineX(),point.getAffineY()}) {
            byte[] n=value.toByteArray();int len=Math.min(32,n.length);
            System.arraycopy(n,n.length-len,raw,end-len,len);end+=32;
        }
        JSONObject msg=new JSONObject().put("type",enrolling?"enroll":"resume").put("publicKey",b64(raw));
        if(enrolling)msg.put("token",token);
        token=null;
        return msg.toString();
    }
    String sign(String nonce) throws Exception {
        if(!nonce.matches("[a-f0-9]{64}"))throw new IllegalArgumentException();
        Signature s=Signature.getInstance("SHA256withECDSA");
        s.initSign((PrivateKey)keys().getKey(alias,null));
        s.update(("DiveRelay/v1|"+nonce).getBytes(StandardCharsets.US_ASCII));
        return new JSONObject().put("type","proof").put("signature",b64(s.sign())).toString();
    }
    synchronized void ready() {
        if(enrolling && !committed) {
            String old=store.getString("alias",null);
            if(!store.edit().putString("alias",alias).putString("origin",origin)
                    .putString("pin",pin).commit()) throw new IllegalStateException();
            committed=true;
            discard(old);
        }
    }
    synchronized void close() {if(enrolling && !committed)discard(alias);}
}
