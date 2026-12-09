import {useEffect,useState} from 'react';
import {useLocalSearchParams,useRouter} from 'expo-router';
import {Image} from 'expo-image';
import {ScrollView,View,useWindowDimensions} from 'react-native';
import {readerAccount} from '@/services/reader-account';
import {config} from '@/services/config';
import {fetchPurchasedChapter,type PurchasedChapter} from '@/services/purchased-chapters';
import {Button,T} from '@/ui/kit';

export default function PurchasedReader() {
  const {chapterId=''}=useLocalSearchParams<{chapterId:string}>();
  const router=useRouter();
  const {width}=useWindowDimensions();
  const [chapter,setChapter]=useState<PurchasedChapter|null>(null);
  const [message,setMessage]=useState('Checking chapter access…');
  useEffect(()=>{
    let active=true;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const controller=new AbortController();
    async function load() {
      try {
        if(!readerAccount) throw new Error('Reader accounts are not configured.');
        const {data,error}=await readerAccount.auth.getSession();
        if(error || !data.session) throw new Error('Sign in to your reader profile.');
        const result=await fetchPurchasedChapter(config.readerApiUrl,chapterId,data.session.access_token,controller.signal);
        if(!active)return;
        setChapter(result);setMessage('');
        timer=setTimeout(load,Math.max(1000,(result.expiresIn-15)*1000));
      } catch(error) {if(active) {setChapter(null);setMessage(error instanceof Error?error.message:'Unable to load chapter.');}}
    }
    void load();
    return ()=>{active=false;controller.abort();if(timer)clearTimeout(timer);};
  },[chapterId]);
  return <ScrollView style={{flex:1,backgroundColor:'#0B0A09'}} contentContainerStyle={{padding:16,gap:12}}>
    <Button label="Back" onPress={()=>router.back()}/>
    <T v="headline">{chapter?.title??'Chapter reader'}</T>
    {!!message && <T v="caption">{message}</T>}
    {chapter?.pages.map(page=><View key={page.number}><Image source={{uri:page.url}} accessibilityLabel={page.alt} accessibilityRole="image" contentFit="contain" style={{width:width-32,aspectRatio:0.68}} cachePolicy="none" /></View>)}
  </ScrollView>;
}
