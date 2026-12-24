package io.github.kisara115522.diverelay;

import android.util.Base64;
import java.io.IOException;
import java.net.Socket;
import java.net.Proxy;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/** A session-scoped byte pipe. Only the paired Mac's Screen Sharing endpoint
 * is reachable. There is no API for sending passwords to the streaming host. */
final class DesktopPipe implements AutoCloseable {
    private final ExecutorService reader=Executors.newSingleThreadExecutor();
    private final ThreadPoolExecutor writer=new ThreadPoolExecutor(1,1,0L,TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<>(64),new ThreadPoolExecutor.AbortPolicy());
    private final Socket socket=new Socket(Proxy.NO_PROXY);
    private final AtomicBoolean pendingRead=new AtomicBoolean();
    private final AtomicBoolean started=new AtomicBoolean();
    private final Consumer<String> deliver;
    private final Runnable failure;
    private volatile boolean closed;

    DesktopPipe(Consumer<String> deliver,Runnable failure) {
        this.deliver=deliver;
        this.failure=failure;
    }

    void open(String origin,String peer) {
        if(closed || !started.compareAndSet(false,true)) return;
        reader.execute(()->{
            try {
                var endpoint=MacRoute.resolve(origin,peer);
                if(closed) return;
                socket.connect(endpoint,9000);
                socket.setTcpNoDelay(true);
                socket.setKeepAlive(true);
                if(!closed) deliver.accept("open");
            } catch (Exception error) {fail();}
        });
    }

    void read() {
        if(closed || !socket.isConnected() || !pendingRead.compareAndSet(false,true))return;
        try {
            reader.execute(()->{
                try {
                    byte[] data=new byte[65536];
                    var stream=socket.getInputStream();
                    int count=stream.read(data);
                    if (count<=0) throw new IOException();
                    // Coalesce fragments already buffered by the OS, never wait
                    // for a full chunk before passing an interactive update.
                    while(count<data.length && stream.available()>0){
                        int n=stream.read(data,count,data.length-count);
                        if(n<=0)break;
                        count+=n;
                    }
                    String message="data:"+Base64.encodeToString(data,0,count,Base64.NO_WRAP);
                    pendingRead.set(false);
                    if(!closed)deliver.accept(message);
                } catch(Exception error){fail();}
            });
        } catch(RejectedExecutionException ignored){fail();}
    }

    void write(String message) {
        if(closed || !socket.isConnected() || message.length()>90000) {fail();return;}
        try {
            writer.execute(()->{
                if(closed)return;
                try {
                    byte[] data=Base64.decode(message,Base64.NO_WRAP);
                    try { socket.getOutputStream().write(data); }
                    finally { java.util.Arrays.fill(data,(byte)0); }
                } catch(Exception error) {fail();}
            });
        } catch(RejectedExecutionException overloaded) {fail();}
    }

    private void fail(){if(!closed)failure.run();}

    @Override public void close(){
        closed=true;
        try {socket.close();}catch(IOException ignored){}
        reader.shutdownNow();
        writer.shutdownNow();
    }
}
