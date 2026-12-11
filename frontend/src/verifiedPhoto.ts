/** Only expose image bytes if the path and the manifest hash match. */
export async function fetchVerifiedPhoto(path: string, sha256: string, signal?: AbortSignal): Promise<Blob | null> {
  try {
    if (signal?.aborted || !/^\/api\/v1\/offline-imagery\/file\/[a-zA-Z0-9_.-]+$/.test(path) || !/^[a-f0-9]{64}$/i.test(sha256) || !globalThis.crypto?.subtle) return null
    const res = await fetch(path,{signal,cache:'default'})
    if (!res.ok || signal?.aborted || !/^image\/(?:jpeg|png)(?:;|$)/i.test(res.headers.get('content-type')??'')) return null
    const limit=10*1024*1024
    if (Number(res.headers.get('content-length')??0)>limit || !res.body) return null
    const reader=res.body.getReader(),chunks:Uint8Array[]=[]
    let total=0
    try {
      while(true){const {done,value}=await reader.read();if(done)break;if(!value)continue;total+=value.byteLength;if(total>limit||signal?.aborted){await reader.cancel();return null;}chunks.push(value);}
    } finally {reader.releaseLock()}
    const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    if (signal?.aborted) return null
    const actual=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('')
    return !signal?.aborted && actual===sha256.toLowerCase() ? new Blob([bytes],{type:res.headers.get('content-type')??'image/jpeg'}) : null
  } catch {return null}
}
