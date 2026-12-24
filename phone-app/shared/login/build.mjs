// Bundle the pinned noVNC package offline. No runtime package manager or CDN.
import {build} from 'esbuild';
import {readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
// Native decoders handle HD video. Avoid blocking the offline sign-in UI
// on the optional WebCodecs H.264 hardware probe in the bundled viewer.
const nativeVideo = {
    name: 'native-video',
    setup(builder) {
        builder.onLoad({filter: /[\\/]@novnc[\\/]novnc[\\/]core[\\/]util[\\/]browser\.js$/}, async ({path})=>{
            const source=await readFile(path,'utf8');
            const probe='supportsWebCodecsH264Decode = await _checkWebCodecsH264DecodeSupport();';
            if (source.split(probe).length!==2) throw new Error('Review updated noVNC codec detection');
            return {contents:source.replace(probe,'supportsWebCodecsH264Decode = false;'),loader:'js'};
        });
    }
};
const result=await build({entryPoints:['viewer.js'],format:'esm',target:'es2022',
    plugins:[nativeVideo],bundle:true,minify:true,charset:'utf8',write:false,legalComments:'inline',
    drop:['console','debugger'],supported:{'inline-script':false}});
const js=result.outputFiles[0].text.trim();
if (/<\/script/i.test(js)) throw new Error('Unsafe inline bundle');
const digest=createHash('sha256').update(js).digest('base64');
const root='node_modules/@novnc/novnc/';
const notices=(await Promise.all(['LICENSE.txt','AUTHORS','docs/LICENSE.MPL-2.0','vendor/pako/LICENSE']
    .map(path=>readFile(root+path,'utf8')))).join('\n');
const source='noVNC 1.7.0 (MPL-2.0). Source: https://registry.npmjs.org/@novnc/novnc/-/novnc-1.7.0.tgz. Modified H.264 discovery: https://github.com/kisara115522/Skydive-Mobile/tree/fix/session-privacy-guard/shared/login';
const html=(await readFile('base.html','utf8')).replace('SCRIPT_DIGEST',digest)
    .replace('SCRIPT_BODY',()=>js);
await writeFile('Viewer.html',html+'\n<!-- '+source+'\n'+notices.replaceAll('--','- -').replace(/[ \t]+$/gm,'')+'\n-->\n');
