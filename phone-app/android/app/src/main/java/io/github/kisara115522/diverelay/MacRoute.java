package io.github.kisara115522.diverelay;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.UnknownHostException;

/** Always connect to the validated numeric address to avoid a second lookup. */
final class MacRoute {
    static boolean privatePeer(InetAddress ip) {
        if (ip==null) return false;
        byte[] bytes=ip.getAddress();
        if (bytes.length==4) return (bytes[0]&255)==100 && (bytes[1]&0xc0)==0x40;
        return bytes.length==16 && (bytes[0]&255)==0xfd && bytes[1]==0x7a &&
                bytes[2]==0x11 && bytes[3]==0x5c && (bytes[4]&255)==0xa1 && (bytes[5]&255)==0xe0;
    }

    static InetSocketAddress select(InetAddress[] results) throws UnknownHostException {
        InetAddress chosen=null;
        for (InetAddress addr: results) {
            if (!privatePeer(addr)) throw new UnknownHostException("Not an exclusive tailnet route");
            if (chosen==null || addr.getAddress().length==4) chosen=addr;
        }
        if (chosen==null) throw new UnknownHostException("No tailnet address");
        return new InetSocketAddress(chosen,5900);
    }

    static InetSocketAddress bound(InetAddress[] answers,String expected) throws UnknownHostException {
        InetSocketAddress peer=select(answers);
        if(!peer.getAddress().getHostAddress().equals(expected))throw new UnknownHostException("Mac address changed");
        return peer;
    }

    static InetSocketAddress resolve(String origin,String expected) throws UnknownHostException {
        String name=RemoteLogin.host(origin,true);
        if(name==null) throw new UnknownHostException("Untrusted origin");
        return bound(InetAddress.getAllByName(name+"."),expected);
    }
}
