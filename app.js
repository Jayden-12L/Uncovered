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
async function loadCredits(song){
  const box=$('#credits-content');
  if(!box)return;
  box.innerHTML='<p class="data-loading">Looking up verified recording credits…</p>';
  const terms='recording:"'+song.trackName.replace(/["\\\\]/g,' ')+'" AND artist:"'+song.artistName.replace(/["\\\\]/g,' ')+'"';
  try{
    const searchUrl='https://musicbrainz.org/ws/2/recording/?query='+encodeURIComponent(terms)+'&fmt=json&limit=5';
    const searchResponse=await fetch(searchUrl,{headers:{'Accept':'application/json'}});
    if(!searchResponse.ok)throw new Error('MusicBrainz search unavailable');
    const searchData=await searchResponse.json();
    const match=(searchData.recordings||[]).sort((a,b)=>(b.score||0)-(a.score||0))[0];
    if(!match||!match.id){box.innerHTML='<p>No matching MusicBrainz recording was found. Credits may be incomplete in the database.</p>';return}
    const detailUrl='https://musicbrainz.org/ws/2/recording/'+match.id+'?inc=artist-credits+releases+work-level-rels+artist-rels&fmt=json';
    const detailResponse=await fetch(detailUrl,{headers:{'Accept':'application/json'}});
    if(!detailResponse.ok)throw new Error('Credit details unavailable');
    const detail=await detailResponse.json();
    const relations=detail.relations||[];
    const creditTypes=['composer','lyricist','writer','producer','engineer','arranger'];
    const credits=[];
    relations.forEach(rel=>{
      const type=(rel.type||'').toLowerCase();
      const person=rel.artist?.name||rel.work?.title;
      if(person&&creditTypes.some(t=>type.includes(t)))credits.push({type:rel.type,name:person});
      (rel.work?.relations||[]).forEach(wr=>{
        if(wr.artist?.name&&creditTypes.some(t=>(wr.type||'').toLowerCase().includes(t)))credits.push({type:wr.type,name:wr.artist.name});
      });
    });
    const unique=[...new Map(credits.map(x=>[(x.type+'|'+x.name).toLowerCase(),x])).values()];
    const artistCredit=(detail['artist-credit']||[]).map(x=>x.name||x.artist?.name).filter(Boolean).join(', ');
    const release=(detail.releases||[])[0];
    const html=unique.length?'<div class="credit-list">'+unique.map(x=>'<div class="credit-item"><span>'+esc(x.type)+'</span><strong>'+esc(x.name)+'</strong></div>').join('')+'</div>':'<p>MusicBrainz has a recording match, but no songwriter or production relationships are listed for it yet.</p>';
    box.innerHTML=html+'<p class="data-source">Recording match: '+esc(artistCredit||song.artistName)+(release?' · '+esc(release.title):'')+' · <a href="https://musicbrainz.org/recording/'+encodeURIComponent(match.id)+'" target="_blank" rel="noopener">View MusicBrainz record ↗</a></p>';
  }catch(error){
    box.innerHTML='<p>Credits could not be loaded right now. You can still <a href="https://musicbrainz.org/search?query='+encodeURIComponent(song.trackName+' '+song.artistName)+'&type=recording" target="_blank" rel="noopener">search MusicBrainz ↗</a>.</p>';
  }
}
function openSong(song){state.current=song;state.previousPage=document.querySelector('.page.active-page')?.id.replace('-page','')||'home';showPage('detail');const saved=state.saved.some(x=>x.trackId===song.trackId);const year=song.releaseDate?new Date(song.releaseDate).getFullYear():'Not listed';const duration=song.trackTimeMillis?Math.floor(song.trackTimeMillis/60000)+' min '+Math.floor(song.trackTimeMillis/1000%60)+' sec':'Not listed';$('#song-detail').innerHTML=`
<div class="detail-hero"><img class="detail-cover" src="${esc(artwork(song.artworkUrl100))}" alt="Album artwork"><div class="detail-meta"><div class="eyebrow">THE SONG, UNCOVERED</div><h1>${esc(song.trackName)}</h1><div class="detail-artist">${esc(song.artistName)}</div><div class="detail-album">${esc(song.collectionName||'Single')} · ${year}</div><div class="detail-actions"><button class="action-button" id="save-song">${saved?'✓ Saved':'☆ Save song'}</button><button class="action-button secondary" id="search-artist">More by this artist ↗</button></div></div></div>
<div class="detail-body"><div class="detail-main"><div class="eyebrow">LOOK CLOSER</div><h2>There's more to this song.</h2><p>Every track has layers: the words on the surface, the ideas underneath, and the world in which it was created. This is where we start pulling those threads apart.</p>
<div class="analysis-placeholder"><h3>Verified credits</h3><div id="credits-content"><p>Loading recording credits…</p></div></div>
<div class="analysis-placeholder"><h3>The story behind the song</h3><p>Documented background and artist interviews will be added here with source links. We won't present guesses as confirmed songwriter intentions.</p><p class="data-source"><a href="https://www.google.com/search?q=${encodeURIComponent(song.trackName+" "+song.artistName+" interview songwriting inspiration")}" target="_blank" rel="noopener">Find songwriter interviews ↗</a></p></div>
<div class="analysis-placeholder"><h3>Lyrics, unpacked</h3><p>A closer reading of the song’s sections, imagery, metaphors, and recurring ideas — without reproducing copyrighted lyrics in full.</p></div>
<div class="analysis-placeholder"><h3>What it could mean</h3><p>Explore the themes and possible interpretations. A song can hold more than one meaning, and your own reading matters too.</p></div>
<div class="analysis-placeholder"><h3>Content guide</h3><p>An explanatory advisory for mature themes, language, and other content — not an official age rating.</p></div></div>
<aside class="detail-sidebar"><h3>At a glance</h3><div class="meta-row"><span>Artist</span><strong>${esc(song.artistName)}</strong></div><div class="meta-row"><span>Album</span><strong>${esc(song.collectionName||'Single')}</strong></div><div class="meta-row"><span>Released</span><strong>${year}</strong></div><div class="meta-row"><span>Track length</span><strong>${duration}</strong></div><div class="meta-row"><span>Genre</span><strong>${esc(song.primaryGenreName||'Not listed')}</strong></div><div class="meta-row"><span>Label</span><strong>${esc(song.recordLabel||'Not listed')}</strong></div></aside></div>`;
$('#save-song').addEventListener('click',()=>toggleSave(song));$('#search-artist').addEventListener('click',()=>{showPage('home');$('#search-input').value=song.artistName;search(song.artistName)});loadCredits(song)}
function toggleSave(song){const i=state.saved.findIndex(x=>x.trackId===song.trackId);if(i>=0){state.saved.splice(i,1);toast('Removed from your saved songs')}else{state.saved.push(song);toast('Saved to your collection')}localStorage.setItem('uncovered-saved',JSON.stringify(state.saved));updateSavedCount();if(state.current?.trackId===song.trackId)$('#save-song').textContent=i>=0?'☆ Save song':'✓ Saved';if($('#saved-page').classList.contains('active-page'))renderSaved()}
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