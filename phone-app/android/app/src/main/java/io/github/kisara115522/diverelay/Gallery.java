package io.github.kisara115522.diverelay;

import android.content.ContentResolver;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.net.Uri;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.multi.qrcode.QRCodeMultiReader;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/** Only the one image chosen by the user is read, in memory on the phone. */
final class Gallery {
    static String read(ContentResolver resolver, Uri uri) throws Exception {
        if (uri==null || !"content".equals(uri.getScheme())) throw new IllegalArgumentException();
        Bitmap bitmap=ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver,uri),(decoder,info,source)->{
            int w=info.getSize().getWidth(), h=info.getSize().getHeight();
            double scale=Math.min(1.,2048./Math.max(w,h));
            decoder.setTargetSize(Math.max(1,(int)(w*scale)),Math.max(1,(int)(h*scale)));
            decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
        });
        try {
            int w=bitmap.getWidth(),h=bitmap.getHeight();
            int[] pixels=new int[w*h];
            bitmap.getPixels(pixels,0,w,0,0,w,h);
            return decode(w,h,pixels);
        } finally {bitmap.recycle();}
    }

    static String decode(int w,int h,int[] pixels) throws Exception {
        BinaryBitmap image=new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(w,h,pixels)));
        Result[] codes=new QRCodeMultiReader().decodeMultiple(image,Map.of(DecodeHintType.TRY_HARDER,Boolean.TRUE));
        Set<String> unique=new LinkedHashSet<>();
        for(Result code:codes) unique.add(code.getText());
        if(unique.size()!=1) throw new IllegalArgumentException();
        return unique.iterator().next();
    }
}
