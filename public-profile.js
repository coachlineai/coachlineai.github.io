import {wirePageMessage} from './page-message.js?v=pilot8join';
import {publicDb} from './supabase-client.js';
import {renderProfile} from './profile-render.js?v=pageowner1';
const isMatthias=location.pathname.endsWith('/matthias.html');
const slug=isMatthias?'matthias':new URLSearchParams(location.search).get('slug');
try{
 const {data,error}=await publicDb.from('published_pages').select('content').eq('slug',slug||'').maybeSingle();
 if(error)throw error;
 if(data){renderProfile(data.content,document,slug);wirePageMessage(document,slug,data.content.name);
   const {data:full}=await publicDb.rpc('launch_is_full',{page_slug:slug});
   if(full){const button=document.querySelector('.contact a.message, .contact a');if(button && !button.href.startsWith('sms:'))button.textContent='Join the waitlist';}}
 else document.querySelector('main').textContent='This creator hasn’t published a page yet.';
}catch{document.querySelector('main').textContent='Unable to load this page. Please try again.';}
