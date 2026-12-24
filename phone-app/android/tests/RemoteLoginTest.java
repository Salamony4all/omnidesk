package io.github.kisara115522.diverelay;

/** Run with assertions enabled. No network or installed viewer required. */
public final class RemoteLoginTest {
    public static void main(String[] args) throws Exception {
        String origin="https://studio.tail123.ts.net:8443";
        assert "vnc://studio.tail123.ts.net:5900".equals(RemoteLogin.viewerAddress(origin,true));
        assert RemoteLogin.viewerAddress(origin,false)==null;
        assert "studio.tail123.ts.net".equals(RemoteLogin.host(origin,null));
        for(String bad:new String[]{
            "http://studio.tail123.ts.net:8443","https://127.0.0.1:8443",
            "https://user@studio.tail123.ts.net:8443","https://studio.tail123.ts.net:8443/#secret",
            "https://studio.tail123.ts.net:8443?x=1","https://studio.tail123.ts.net.attacker.example:8443",
            "https://foo.bar.baz.ts.net:8443","https://a.tail.ts.net:590000",
            "https://studio.tail123.ts.net:443","https://.tail123.ts.net:8443",
            "https://fake:bad@studio.tail123.ts.net:8443","https://studio.tail123.ts.net:8443/stream"
        }) assert RemoteLogin.viewerAddress(bad,true)==null : bad;

        for (String ip:new String[]{"100.64.0.1","100.127.255.254","fd7a:115c:a1e0::1"}) {
            var address=java.net.InetAddress.getByName(ip);
            assert MacRoute.privatePeer(address);
            assert MacRoute.select(new java.net.InetAddress[]{address}).getPort()==5900;
        }
        for (String ip:new String[]{"100.63.255.255","100.128.0.1","192.168.1.1","127.0.0.1",
                "fd7a:115c:a1e1::1","::1","8.8.8.8"}) {
            var invalid=java.net.InetAddress.getByName(ip);
            assert !MacRoute.privatePeer(invalid);
            try {
                MacRoute.select(new java.net.InetAddress[]{java.net.InetAddress.getByName("100.65.0.1"),invalid});
                throw new AssertionError("mixed DNS accepted");
            } catch(java.net.UnknownHostException expected) {}
        }

        var sample=new java.net.InetAddress[]{java.net.InetAddress.getByName("100.65.0.2")};
        assert MacRoute.bound(sample,"100.65.0.2").getPort()==5900;
        for(String mismatch:new String[]{"100.65.0.3","",null}){
            try {MacRoute.bound(sample,mismatch);throw new AssertionError("different Mac");}
            catch(java.net.UnknownHostException expected){}
        }

        var r=new RemoteLogin.ReturnCheck();
        r.background();
        assert !r.consume(origin);
        r.opening(origin);
        assert !r.consume(origin);
        r.opening(origin);r.background();
        assert r.consume(origin);
        assert !r.consume(origin);
        r.opening(origin);r.background();
        assert !r.consume("https://other.tail123.ts.net:8443");
        r.opening(origin);r.cancel();r.background();
        assert !r.consume(origin);
        System.out.println("PASS private host validation, no credentials, explicit single-use return");
    }
}
