package io.github.kisara115522.diverelay;

/** Visible dimensions from the host's progressive 4:2:0 AVC parameter set. */
final class AvcSize {
    private final byte[] bits;
    private int pos, length;

    private AvcSize(byte[] packet,int start,int end) {
        if(start<0 || end>packet.length || end-start<5 || end-start>4096)
            throw new IllegalArgumentException("Invalid AVC parameter set");
        bits=new byte[end-start];
        int zeroes=0;
        for(int i=start;i<end;i++){
            if(zeroes==2 && packet[i]==3){zeroes=0;continue;}
            bits[length++]=packet[i];
            zeroes=packet[i]==0 ? zeroes+1:0;
        }
    }

    private int read(int n) {
        if(pos+n>length*8)throw new IllegalArgumentException("Truncated SPS");
        int result=0;
        while(n-->0) {
            result=(result<<1)|((bits[pos>>3]>>(7-(pos&7)))&1);
            pos++;
        }
        return result;
    }
    private int ue() {
        int n=0;
        while(read(1)==0)if(++n>20)throw new IllegalArgumentException("Malformed SPS");
        return (1<<n)-1+read(n);
    }

    static int[] from(byte[] data,int start,int end) {
        AvcSize b=new AvcSize(data,start,end);
        int profile=b.read(8);
        b.read(16); b.ue();
        if(profile==100 || profile==110 || profile==122 || profile==244) {
            if(b.ue()!=1)throw new IllegalArgumentException("Expected 4:2:0");
            b.ue(); b.ue(); b.read(1);
            if(b.read(1)!=0)throw new IllegalArgumentException("Custom scaling matrices");
        } else if(profile!=66 && profile!=77 && profile!=88) {
            throw new IllegalArgumentException("Unexpected H.264 profile");
        }
        b.ue();
        int order=b.ue();
        if(order==0) b.ue();
        else if(order==1){
            b.read(1);b.ue();b.ue();
            int count=b.ue();
            if(count>255)throw new IllegalArgumentException("Invalid picture order");
            for(int i=0;i<count;i++)b.ue();
        } else if(order!=2)throw new IllegalArgumentException("Unexpected picture order");
        b.ue();b.read(1);
        int width=16*(b.ue()+1),height=16*(b.ue()+1);
        if(b.read(1)==0)throw new IllegalArgumentException("Expected progressive video");
        b.read(1);
        if(b.read(1)!=0){
            width-=2*(b.ue()+b.ue());
            height-=2*(b.ue()+b.ue());
        }
        if(width<16 || height<16 || width>4096 || height>4096 || (long)width*height>9437184L)
            throw new IllegalArgumentException("Unsupported video size");
        return new int[]{width,height};
    }
}
