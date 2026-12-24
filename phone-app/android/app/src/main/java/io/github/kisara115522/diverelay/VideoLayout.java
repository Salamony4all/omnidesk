package io.github.kisara115522.diverelay;

/** Preserve the complete desktop and reserve a fixed strip for voice controls. */
final class VideoLayout {
    final int width, height, top;
    private VideoLayout(int width,int height,int top){
        this.width=width;this.height=height;this.top=top;
    }

    static VideoLayout fit(int viewWidth,int viewHeight,int videoWidth,int videoHeight,int reserved){
        if(Math.min(Math.min(viewWidth,viewHeight),Math.min(videoWidth,videoHeight))<1)
            throw new IllegalArgumentException("Invalid viewport");
        int limit=Math.max(1,viewHeight-Math.max(0,reserved));
        double scale=Math.min(viewWidth/(double)videoWidth,limit/(double)videoHeight);
        int w=Math.max(1,(int)Math.round(videoWidth*scale));
        int h=Math.max(1,(int)Math.round(videoHeight*scale));
        // A letterboxed desktop keeps its original position whenever it fits.
        return new VideoLayout(w,h,Math.min((viewHeight-h)/2,limit-h));
    }
}
