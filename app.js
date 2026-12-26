const API='https://itunes.apple.com/search';
const state={results:[],saved:JSON.parse(localStorage.getItem('uncovered-saved')||'[]'),current:null,previousPage:'home'};
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(message){const t=$('#toast');t.textContent=message;t.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.classList.remove('show'),2300)}
function updateSavedCount(){$('#saved-count').textContent=state.saved.length}
function showPage(name){document.querySelectorAll('.page').forEach(p=>p.classList.remove('active-page'));const page=$('#'+name+'-page');if(page)page.classList.add('active-page');document.querySelectorAll('.nav-link').forEach(b=>b.classList.toggle('active',b.dataset.page===name));window.scrollTo({top:0,behavior:'smooth'});if(name==='saved')renderSaved()}
function artwork(url){return (url||'').replace('100x100bb','600x600bb')}
function card(song){return '<article class="song-card" data-track="'+song.trackId+'"><img loading="lazy" src="'+esc(artwork(song.artworkUrl100))+'" alt="Album artwork for '+esc(song.trackName)+'"><div class="song-card-info"><div class="song-card-title">'+esc(song.trackName)+'</div><div class="song-card-artist">'+esc(song.artistName)+'</div><div class="song-card-year">'+(song.releaseDate?new Date(song.releaseDate).getFullYear():'')+'</div></div></article>'}
function renderResults(items,target){$(target).innerHTML=items.map(card).join('');$(target).querySelectorAll('.song-card').forEach(el=>el.addEventListener('click',()=>{const song=items.find(x=>String(x.trackId)===el.dataset.track);if(song)openSong(song)}))}
async function search(term){$('#search-section').classList.remove('hidden');$('#search-heading').textContent='“'+term+'”';$('#search-status').textContent='Finding your songs…';$('#results-grid').innerHTML='';$('#search-section').scrollIntoView({behavior:'smooth',block:'start'});try{const url=API+'?term='+encodeURIComponent(term)+'&entity=song&limit=24&country=US';const response=await fetch(url);if(!response.ok)throw new Error('Search unavailable');const data=await response.json();state.results=data.results||[];if(!state.results.length){$('#search-status').textContent='No songs found. Try another title or artist.';return}$('#search-status').textContent=state.results.length+' discoveries';renderResults(state.results,'#results-grid')}catch(e){$('#search-status').textContent='Could not load results. Check your connection and try again.'}}
function openSong(song,options={}){state.current=song;state.previousPage=document.querySelector('.page.active-page')?.id.replace('-page','')||'home';try{sessionStorage.setItem('uncovered-current-song',JSON.stringify(song));sessionStorage.setItem('uncovered-previous-page',state.previousPage)}catch(e){}showPage('detail');const saved=state.saved.some(x=>x.trackId===song.trackId);const year=song.releaseDate?new Date(song.releaseDate).getFullYear():'Not listed';const duration=song.trackTimeMillis?Math.floor(song.trackTimeMillis/60000)+' min '+Math.floor(song.trackTimeMillis/1000%60)+' sec':'Not listed';$('#song-detail').innerHTML=`
<div class="detail-hero"><img class="detail-cover" src="${esc(artwork(song.artworkUrl100))}" alt="Album artwork"><div class="detail-meta"><div class="eyebrow">THE SONG, UNCOVERED</div><h1>${esc(song.trackName)}</h1><div class="detail-artist">${esc(song.artistName)}</div><div class="detail-album">${esc(song.collectionName||'Single')} · ${year}</div><div class="detail-actions"><button class="action-button" id="save-song">${saved?'✓ Saved':'☆ Save song'}</button><button class="action-button secondary" id="search-artist">More by this artist ↗</button></div></div></div>
<div class="music-review-grid">
  <section class="music-panel"><div class="eyebrow">TAKE IT WITH YOU</div><h3>Listen to the song.</h3><div class="music-service-links">
    <a class="music-service-link" href="https://open.spotify.com/search/${encodeURIComponent(song.trackName+' '+song.artistName)}" target="_blank" rel="noopener">Spotify <span>↗</span></a>
    <a class="music-service-link" href="https://music.youtube.com/search?q=${encodeURIComponent(song.trackName+' '+song.artistName)}" target="_blank" rel="noopener">YouTube Music <span>↗</span></a>
    ${song.trackViewUrl?'<a class="music-service-link" href="'+esc(song.trackViewUrl)+'" target="_blank" rel="noopener">Apple Music <span>↗</span></a>':''}
  </div></section>
  <section class="music-panel"><div class="eyebrow">CRITICAL RECEPTION</div><h3>What did the critics think?</h3>
    <div class="review-source-row"><div><strong>Pitchfork</strong><small>Album review and score</small></div><a href="https://pitchfork.com/search/?query=${encodeURIComponent((song.collectionName||song.trackName)+' '+song.artistName)}" target="_blank" rel="noopener">Find review ↗</a></div>
    <p class="review-note">Pitchfork scores albums, not individual tracks. Uncovered won't display a number unless it can verify the exact album review.</p><a class="community-source-link" href="https://www.google.com/search?q=${encodeURIComponent('site:albumoftheyear.org/album '+(song.collectionName||song.trackName)+' '+song.artistName)}" target="_blank" rel="noopener">Find this album on Album of the Year ↗</a>
  </section>
  <section class="music-panel musicbrainz-panel"><div class="eyebrow">COMMUNITY RATING</div><h3>MusicBrainz</h3><div id="musicbrainz-rating" class="musicbrainz-rating"><span class="rating-loading"></span><span>Checking community ratings…</span></div><p class="review-note">A community average from MusicBrainz users, not a professional critic score.</p></section>
</div>
<div class="detail-body"><div class="detail-main"><div class="eyebrow">LOOK CLOSER</div><h2>There's more to this song.</h2><p>Every track has layers: the words on the surface, the ideas underneath, and the world in which it was created. This is where we start pulling those threads apart.</p>
<div class="analysis-placeholder ai-analysis-card"><div class="ai-heading"><div><div class="eyebrow">THE UNCOVERED DEEP DIVE</div><h3>Let's look beneath the surface.</h3></div><span class="ai-mark">✳</span></div><p id="ai-status">Researching this song and gathering sources. This can take a little while.</p><div id="ai-analysis"></div></div></div>
<aside class="detail-sidebar"><h3>At a glance</h3><div class="meta-row"><span>Artist</span><strong>${esc(song.artistName)}</strong></div><div class="meta-row"><span>Album</span><strong>${esc(song.collectionName||'Single')}</strong></div><div class="meta-row"><span>Released</span><strong>${year}</strong></div><div class="meta-row"><span>Track length</span><strong>${duration}</strong></div><div class="meta-row"><span>Genre</span><strong>${esc(song.primaryGenreName||'Not listed')}</strong></div><div class="meta-row"><span>Label</span><strong>${esc(song.recordLabel||'Not listed')}</strong></div></aside></div>`;
$('#save-song').addEventListener('click',()=>toggleSave(song));loadMusicBrainzRating(song);$('#search-artist').addEventListener('click',()=>{showPage('home');$('#search-input').value=song.artistName;search(song.artistName)});let cached=null;try{cached=JSON.parse(sessionStorage.getItem('uncovered-deep-dive')||'null')}catch(e){}if(cached&&cached.trackId===song.trackId&&cached.data){$('#ai-status').textContent=cached.status||'Research complete';renderDeepDive(cached.data)}else generateDeepDive(song)}

const musicBrainzCache=new Map();
const musicBrainzWait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function musicBrainzMatch(recording,song){
  const title=String(recording.title||'').trim().toLowerCase();
  const wanted=String(song.trackName||'').trim().toLowerCase();
  const credits=(recording['artist-credit']||[]).map(x=>typeof x==='string'?'':x.name||x.artist?.name||'').join(' ').toLowerCase();
  const artist=String(song.artistName||'').toLowerCase();
  return title===wanted && !!credits && (credits.includes(artist)||artist.includes(credits));
}
async function loadMusicBrainzRating(song){
  const target=$('#musicbrainz-rating');
  if(!target)return;
  const cacheKey=String(song.trackId);
  if(musicBrainzCache.has(cacheKey)){renderMusicBrainzRating(musicBrainzCache.get(cacheKey));return;}
  target.innerHTML='<span class="rating-loading"></span><span>Checking community ratings…</span>';
  try{
    const query='recording:"'+String(song.trackName).replace(/["\\]/g,' ')+'" AND artist:"'+String(song.artistName).replace(/["\\]/g,' ')+'"';
    const searchUrl='https://musicbrainz.org/ws/2/recording/?fmt=json&limit=8&query='+encodeURIComponent(query);
    const searchResponse=await fetch(searchUrl,{headers:{Accept:'application/json'}});
    if(!searchResponse.ok)throw new Error('MusicBrainz search is temporarily unavailable.');
    const searchData=await searchResponse.json();
    const candidates=searchData.recordings||[];
    const match=candidates.find(r=>musicBrainzMatch(r,song));
    if(!match){const result={status:'none',trackId:song.trackId};musicBrainzCache.set(cacheKey,result);renderMusicBrainzRating(result);return;}
    await musicBrainzWait(1100);
    const detailResponse=await fetch('https://musicbrainz.org/ws/2/recording/'+encodeURIComponent(match.id)+'?fmt=json&inc=ratings',{headers:{Accept:'application/json'}});
    if(!detailResponse.ok)throw new Error('The community rating could not be loaded.');
    const detail=await detailResponse.json();
    const rating=detail.rating||{};
    const value=Number(rating.value);
    const votes=Number(rating['votes-count']||0);
    const result=Number.isFinite(value)&&votes>0?{status:'rated',value,votes,url:'https://musicbrainz.org/recording/'+match.id}:{status:'unrated',url:'https://musicbrainz.org/recording/'+match.id};
    musicBrainzCache.set(cacheKey,result);
    result.trackId=song.trackId;
    renderMusicBrainzRating(result);
  }catch(error){
    renderMusicBrainzRating({status:'error',trackId:song.trackId,message:error.message||'Could not retrieve this rating.'});
  }
}
function renderMusicBrainzRating(result){
  if(state.current?.trackId && result.trackId && state.current.trackId!==result.trackId)return;
  const target=$('#musicbrainz-rating');
  if(!target)return;
  if(result.status==='rated'){
    target.innerHTML='<strong class="community-score">'+result.value.toFixed(1)+'/5</strong><span class="community-votes">'+result.votes.toLocaleString()+' community '+(result.votes===1?'rating':'ratings')+'</span><a class="community-source-link" href="'+esc(result.url)+'" target="_blank" rel="noopener">View on MusicBrainz ↗</a>';
  }else if(result.status==='unrated'||result.status==='none'){
    target.innerHTML='<span class="community-empty">No community rating available yet.</span>'+(result.url?'<a class="community-source-link" href="'+esc(result.url)+'" target="_blank" rel="noopener">View recording ↗</a>':'');
  }else{
    target.innerHTML='<span class="community-empty">Rating temporarily unavailable.</span><button type="button" class="rating-retry" id="retry-musicbrainz">Try again</button>';
    $('#retry-musicbrainz')?.addEventListener('click',()=>loadMusicBrainzRating(state.current||{}));
  }
}

function toggleSave(song){const i=state.saved.findIndex(x=>x.trackId===song.trackId);if(i>=0){state.saved.splice(i,1);toast('Removed from your saved songs')}else{state.saved.push(song);toast('Saved to your collection')}localStorage.setItem('uncovered-saved',JSON.stringify(state.saved));updateSavedCount();if(state.current?.trackId===song.trackId)$('#save-song').textContent=i>=0?'☆ Save song':'✓ Saved';if($('#saved-page').classList.contains('active-page'))renderSaved()}

const SUPABASE_URL = window.UNCOVERED_CONFIG?.supabaseUrl || "";
const SUPABASE_ANON_KEY = window.UNCOVERED_CONFIG?.supabaseAnonKey || "";

function renderDeepDive(data){
  const a=data.analysis||{};
  const root=$('#ai-analysis');
  const section=(heading,body)=>body?'<section class="ai-section"><h4>'+esc(heading)+'</h4>'+body+'</section>':'';
  const paragraph=value=>value?'<p>'+esc(value)+'</p>':'';
  const list=(items,fn)=>Array.isArray(items)&&items.length?'<div class="ai-list">'+items.map(fn).join('')+'</div>':'';
  let html='';
  html+=section('The short version',paragraph(a.overview));
  html+=section('The story behind it',paragraph(a.background));
  html+=section('Themes worth exploring',list(a.themes,x=>'<article><strong>'+esc(x.name||'Theme')+'</strong>'+paragraph(x.analysis)+'</article>'));
  html+=section('A closer reading',paragraph(a.close_reading));
  html+=section('Possible interpretations',list(a.interpretations,x=>'<article><strong>'+esc(x.reading||'Interpretation')+'</strong>'+paragraph(x.reasoning)+'</article>'));
  const cleanliness=a.cleanliness_rating||{};
  const cleanlinessParts=[];
  if(Number.isFinite(Number(cleanliness.score)) && Number(cleanliness.score)>=1 && Number(cleanliness.score)<=5){
    const score=Math.round(Number(cleanliness.score));
    const labels={1:'Very explicit',2:'Mostly explicit',3:'Mixed',4:'Mostly clean',5:'Very clean'};
    cleanlinessParts.push('<p><strong>'+score+'/5 · '+labels[score]+'</strong></p>');
  }
  if(cleanliness.reasoning)cleanlinessParts.push(paragraph(cleanliness.reasoning));
  if(cleanliness.confidence)cleanlinessParts.push('<p><strong>Confidence:</strong> '+esc(cleanliness.confidence)+'</p>');
  html+=section('Cleanliness rating',cleanlinessParts.length?cleanlinessParts.join(''):'<p>Not enough reliable information to rate this song.</p>');
  const language=a.explicit_language||{};
  const languageParts=[];
  if(language.level)languageParts.push('<p><strong>Language level:</strong> '+esc(language.level)+'</p>');
  if(Array.isArray(language.words)&&language.words.length)languageParts.push('<p><strong>Words identified:</strong> '+language.words.map(esc).join(', ')+'</p>');
  if(language.context)languageParts.push(paragraph(language.context));
  if(language.impact)languageParts.push('<p><strong>Effect on the song:</strong> '+esc(language.impact)+'</p>');
  if(language.clean_version)languageParts.push('<p><strong>Clean version:</strong> '+esc(language.clean_version)+'</p>');
  html+=section('Explicit language',languageParts.length?languageParts.join(''):'<p>No reliable information about explicit language was available.</p>'); 
  html+=section('Content guide',Array.isArray(a.content_guide)&&a.content_guide.length?'<ul>'+a.content_guide.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'<p>No reliable content advisory was found.</p>');
  html+=section('What is known — and what is interpretation',paragraph(a.confidence_notes));
  if(data.sources?.length)html+=section('Sources', '<ul class="source-list">'+data.sources.map(s=>'<li><a href="'+esc(s.url)+'" target="_blank" rel="noopener">'+esc(s.title||s.url)+' ↗</a></li>').join('')+'</ul>');
  root.innerHTML=html||'<p>No analysis was returned. Please try again.</p>';
}
async function generateDeepDive(song){
  const status=$('#ai-status');
  const root=$('#ai-analysis');
  if(!SUPABASE_URL||!SUPABASE_ANON_KEY){
    status.textContent='The AI engine is built, but it needs your Supabase project URL and public anon key to connect.';
    root.innerHTML='<p>Once connected, Uncovered will research the song, analyze its themes, and attach source links. Your Groq API key stays on the server.</p>';
    return;
  }
  status.textContent='Researching the song and building your deep dive…';
  root.innerHTML='<div class="ai-loading"><span></span><span></span><span></span></div>';
  try{
    const response=await fetch(SUPABASE_URL.replace(/\/$/,'')+'/functions/v1/song-deep-dive',{
      method:'POST',
      headers:{'Content-Type':'application/json','apikey':SUPABASE_ANON_KEY,'Authorization':'Bearer '+SUPABASE_ANON_KEY},
      body:JSON.stringify({title:song.trackName,artist:song.artistName,album:song.collectionName||'',year:song.releaseDate?new Date(song.releaseDate).getFullYear():'',genre:song.primaryGenreName||''})
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'The deep dive could not be generated.');
    status.textContent='Research complete · '+new Date(data.generatedAt||Date.now()).toLocaleString();
    try{sessionStorage.setItem('uncovered-deep-dive',JSON.stringify({trackId:song.trackId,data,status:status.textContent}))}catch(e){}
    renderDeepDive(data);
  }catch(error){
    status.textContent=error.message||'Could not generate the deep dive. Try again in a moment.';
    root.innerHTML='<button class="outline-button" id="retry-deep-dive">Try again</button>';
    $('#retry-deep-dive')?.addEventListener('click',()=>generateDeepDive(song));
  }
}
function renderSaved(){const grid=$('#saved-grid');$('#saved-empty').style.display=state.saved.length?'none':'block';grid.style.display=state.saved.length?'grid':'none';renderResults(state.saved,'#saved-grid')}
$('#search-form').addEventListener('submit',e=>{e.preventDefault();const term=$('#search-input').value.trim();if(term)search(term)});
$('#clear-search').addEventListener('click',()=>{$('#search-section').classList.add('hidden');$('#search-input').value=''});
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.page)));
document.querySelectorAll('[data-topic]').forEach(b=>b.addEventListener('click',()=>{const topic=b.dataset.topic;showPage('home');$('#search-input').value=topic;search(topic)}));
document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>showPage(b.dataset.go)));
$('#back-button').addEventListener('click',()=>showPage(state.previousPage==='detail'?'home':state.previousPage));
$('#theme-toggle').addEventListener('click',()=>{document.body.classList.toggle('dark');const dark=document.body.classList.contains('dark');$('#theme-toggle').textContent=dark?'☀':'☾';localStorage.setItem('uncovered-theme',dark?'dark':'light')});
if(localStorage.getItem('uncovered-theme')==='dark'){document.body.classList.add('dark');$('#theme-toggle').textContent='☀'}
updateSavedCount();
try{const restored=JSON.parse(sessionStorage.getItem('uncovered-current-song')||'null');if(restored&&restored.trackId)openSong(restored,{restore:true})}catch(e){}