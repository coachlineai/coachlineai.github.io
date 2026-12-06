import {wirePageMessage} from './page-message.js?v=directory1';
import {publicDb} from './supabase-client.js';
import {renderProfile} from './profile-render.js?v=pageowner1';
const isMatthias=location.pathname.endsWith('/matthias.html');
const slug=isMatthias?'matthias':new URLSearchParams(location.search).get('slug');
try{
 const [{data,error},entry]=await Promise.all([
   publicDb.from('published_pages').select('content').eq('slug',slug||'').maybeSingle(),
   publicDb.rpc('page_message_entry',{page_slug:slug||''})
 ]);
 if(error)throw error;
 if(data){
   renderProfile(data.content,document,slug);
   wirePageMessage(document,slug,data.content.name,entry.data);
 }
 else document.querySelector('main').textContent='This creator hasn’t published a page yet.';
}catch{document.querySelector('main').textContent='Unable to load this page. Please try again.';}
