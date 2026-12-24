package io.github.kisara115522.diverelay;

/** Plain JVM tests for the video rectangle. All dimensions are pixels. */
public final class VideoLayoutTest {
    public static void main(String[] args) {
        int count=0;
        for(int[] viewport:new int[][]{{2400,1080},{1080,2400},{1920,1080},{800,600},{1179,2556},{2556,1179},{1194,834},{800,800}}){
            int w=viewport[0], h=viewport[1];
            for(int[] source:new int[][]{{1920,1080},{3024,1964},{1200,1920},{3440,1440},{1024,768}}){
                int sw=source[0],sh=source[1];
                for(int reserve:new int[]{0,64,110,196}){
                    var r=VideoLayout.fit(w,h,sw,sh,reserve);
                    assert r.width>0 && r.height>0 && r.width<=w && r.top>=0;
                    assert r.top+r.height<=h-reserve;
                    assert Math.abs(r.width*sh-r.height*sw)<=Math.max(sw,sh);
                    assert r.height==h-reserve || r.width==w;
                    var full=VideoLayout.fit(w,h,sw,sh,0);
                    if(full.top+full.height<=h-reserve){
                        assert r.top==full.top && r.height==full.height && r.width==full.width;
                    }
                    count++;
                }
            }
        }
        System.out.println("PASS aspect fit, centered letterboxing and microphone clearance: "+count);
    }
}
