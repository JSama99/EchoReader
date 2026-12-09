import {useEffect,useState} from 'react';
import {useLocalSearchParams,useRouter} from 'expo-router';
import {View} from 'react-native';
import {readerAccount} from '@/services/reader-account';
import {Button,T} from '@/ui/kit';

export default function AccountCallback() {
  const {code}=useLocalSearchParams<{code?:string}>();
  const router=useRouter();
  const [message,setMessage]=useState('Signing in…');
  useEffect(()=>{
    if(!code || !readerAccount) return;
    let active=true;
    readerAccount.auth.exchangeCodeForSession(code).then(({error})=>{if(active)setMessage(error?'Could not sign in. Request a new link and open it on this device.':'Signed in.');}).catch(()=>{if(active)setMessage('Could not sign in. Check your connection and try again.');});
    return ()=>{active=false;};
  },[code]);
  return <View style={{flex:1,justifyContent:'center',padding:24,gap:16}}><T v="bodyStrong">{!code || !readerAccount ? 'This sign-in link is invalid or expired.' : message}</T><Button label="Back to profile" onPress={()=>router.replace('/profile')}/></View>;
}
