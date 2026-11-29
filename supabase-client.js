import { createClient } from './vendor/supabase.js';
export const SUPABASE_URL='https://kvpngwwaemdjwchslcov.supabase.co';
export const PUBLISHABLE_KEY='sb_publishable_Ls2Da1rHiPIT8VR-9RbSGw_FkS_ofgL';
export const db=createClient(SUPABASE_URL,PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
export const publicDb=createClient(SUPABASE_URL,PUBLISHABLE_KEY,{auth:{storageKey:'coachline-public',persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
export async function requireUser(){
 const {data:{session}}=await db.auth.getSession();
 if(!session){location.replace('signin.html');return null;}
 const {data,error}=await db.auth.getUser();
 if(error||!data.user){
  if(error?.status>=500||error?.name==='AuthRetryableFetchError')throw new Error('Unable to verify your account. Check your connection and reload.');
  await db.auth.signOut({scope:'local'});location.replace('signin.html');return null;
 }
 return data.user;
}
export async function accountPage(){const {data,error}=await db.from('creator_pages').select('*').order('updated_at',{ascending:false}).limit(1).maybeSingle();if(error)throw error;if(!data)throw new Error('Your page is not ready yet. Please sign out and sign back in.');return data;}
export function publicLink(page){return new URL(page.slug==='matthias'?'matthias.html':'creator.html?slug='+encodeURIComponent(page.slug),location.href).href;}
function showSessionTransition(message) {
 const panel = document.createElement('main');
 const status = document.createElement('p');
 status.setAttribute('role', 'status');
 status.textContent = message;
 const signIn = document.createElement('a');
 signIn.href = 'signin.html';
 signIn.textContent = 'Sign in';
 const signUp = document.createElement('a');
 signUp.href = 'signup.html';
 signUp.textContent = 'Create a trainer account';
 panel.append(status, signIn, document.createTextNode(' · '), signUp);
 document.body.replaceChildren(panel);
}

export function protectRestoredPage(){
 window.addEventListener('pagehide', event => {
  if (event.persisted) showSessionTransition('Checking your account…');
 });
 window.addEventListener('pageshow', event => {
  // A cached dashboard may belong to a previous login. Load the current session afresh.
  if (event.persisted) location.reload();
 });
 db.auth.onAuthStateChange(event => {
  if (event === 'SIGNED_OUT') {
   showSessionTransition('You’re signed out. Opening sign-in…');
   location.replace('signin.html');
  }
 });
}
