/** Shared website reader endpoint. Tokens must come from a verified reader session. */
import {config} from './config';
export type PurchasedPage = {number:number;alt:string;url:string};
export type PurchasedChapter = {chapterId:string;title:string;expiresIn:number;pages:PurchasedPage[]};

export async function fetchPurchasedChapter(baseUrl:string,chapterId:string,accessToken:string,signal?:AbortSignal):Promise<PurchasedChapter> {
  const base=new URL(baseUrl);
  if(base.username || base.password || base.origin!==config.readerApiUrl || !/^[a-z0-9-]{1,80}$/.test(chapterId) || !accessToken) throw new Error('Invalid reader configuration');
  const url=new URL(`/api/reader/chapters/${encodeURIComponent(chapterId)}`,base.origin);
  const response=await fetch(url.toString(),{headers:{Authorization:`Bearer ${accessToken}`},cache:'no-store',signal});
  if(response.status===401) throw new Error('Please sign in again.');
  if(response.status===403) throw new Error('This profile does not own this chapter.');
  if(!response.ok) throw new Error('Chapter is temporarily unavailable.');
  const data=await response.json();
  if(data.chapterId!==chapterId || typeof data.title!=='string' || !Number.isFinite(data.expiresIn) || data.expiresIn<=0 || !Array.isArray(data.pages) || !data.pages.length) throw new Error('Invalid chapter response.');
  let previous=0;
  for(const page of data.pages) {
    if(!Number.isInteger(page.number) || page.number<=previous || typeof page.alt!=='string' || typeof page.url!=='string') throw new Error('Invalid chapter page.');
    const pageUrl=new URL(page.url);
    if(pageUrl.protocol!=='https:' || pageUrl.username || pageUrl.password) throw new Error('Invalid chapter page URL.');
    previous=page.number;
  }
  return data as PurchasedChapter;
}
