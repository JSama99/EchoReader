import 'react-native-url-polyfill/auto';
import {createClient} from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import {Platform} from 'react-native';
import {config} from './config';

const storage = {
  getItem: async (key:string) => {
    if(Platform.OS === 'web') return globalThis.localStorage?.getItem(key) ?? null;
    const count=Number(await SecureStore.getItemAsync(`${key}.count`));
    if(!Number.isInteger(count) || count<1 || count>100) return null;
    const chunks=await Promise.all(Array.from({length:count},(_,i)=>SecureStore.getItemAsync(`${key}.${i}`)));
    return chunks.some(x=>x===null) ? null : chunks.join('');
  },
  setItem: async (key:string,value:string) => {
    if(Platform.OS === 'web') {globalThis.localStorage?.setItem(key,value);return;}
    const old=Number(await SecureStore.getItemAsync(`${key}.count`)) || 0;
    const chunks=value.match(/[\s\S]{1,1000}/g) ?? [''];
    await SecureStore.deleteItemAsync(`${key}.count`);
    for(let i=0;i<chunks.length;i++) await SecureStore.setItemAsync(`${key}.${i}`,chunks[i]);
    await SecureStore.setItemAsync(`${key}.count`,String(chunks.length));
    for(let i=chunks.length;i<old;i++) await SecureStore.deleteItemAsync(`${key}.${i}`);
  },
  removeItem: async (key:string) => {
    if(Platform.OS === 'web') {globalThis.localStorage?.removeItem(key);return;}
    const count=Number(await SecureStore.getItemAsync(`${key}.count`)) || 0;
    await SecureStore.deleteItemAsync(`${key}.count`);
    for(let i=0;i<Math.min(count,100);i++) await SecureStore.deleteItemAsync(`${key}.${i}`);
  },
};
export const readerAccount = config.backendUrl && config.backendKey ? createClient(config.backendUrl,config.backendKey,{
  auth:{storage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,flowType:'pkce'},
}) : null;
