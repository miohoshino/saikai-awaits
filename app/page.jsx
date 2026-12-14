"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase, supabaseConfigured } from "../lib/supabase";
import Admin from "./Admin";

const navItems=[
  ["home","ホーム","⌂"],
  ["people","つながる","♙"],
  ["community","クラブ","♧"],
  ["me","マイページ","○"],
  ["videos","動画","▶"]
];

const PEOPLE_CATEGORIES=["AI","釣り","音楽","芸術","地域のお店"];
const CLUB_IMAGE_BUCKET="club-images";
const CLUB_COLUMNS="id,name,activity,description,district,venue,frequency,contacts,is_paid,minors_ok,image_url,updated_at,created_at";

function normTag(t=""){return t.normalize("NFKC").trim().toLowerCase();}
const MAX_TAGS=20;
function uniqueTags(list){const seen=new Set();return list.filter(t=>{const k=normTag(t);if(!k||seen.has(k))return false;seen.add(k);return true;});}

function formatDay(v){
  if(!v) return "";
  const d=new Date(v);
  return `${d.getFullYear()}/${d.getMonth()+1}/${d.getDate()}`;
}

function toPerson(x){
  const allTags=uniqueTags(x.tags||[]);
  return {
    id:x.id,
    name:x.name,
    area:x.area,
    bio:x.bio||"",
    tags:allTags.slice(0,6),
    rawTags:allTags,
    avatar:x.avatar_url||"",
    minor:!!x.is_minor,
    spotDistricts:x.spot_districts||[],
    spotPlaces:x.spot_places||[],
    contacts:Array.isArray(x.contacts)?x.contacts:[]
  };
}

function personCategories(person){
  const tags=person.rawTags.map(normTag);
  const hit=PEOPLE_CATEGORIES.filter(c=>tags.includes(normTag(c)));
  return hit.length?hit:["その他"];
}

function MinorBadge(){
  return <span className="minorBadge">未成年</span>;
}

function Avatar({person,size=54}){
  if(person?.avatar) return <img className="avatar" src={person.avatar} alt="" style={{width:size,height:size}}/>;
  return <span className="avatar avatarInitial" aria-hidden="true" style={{width:size,height:size,fontSize:size*.4}}>{(person?.name||"?").slice(0,1)}</span>;
}

export default function Page(){
  const [userId,setUserId]=useState("");
  const [invite,setInvite]=useState("");
  const [gateMode,setGateMode]=useState("invite");
  const [login,setLogin]=useState({id:"",pw:""});
  const [recover,setRecover]=useState({id:"",year:"",month:"",pw:"",pw2:""});
  const [reentry,setReentry]=useState({code:"",checked:false,loginId:null,newId:"",year:"",month:"",pw:"",pw2:""});
  const [clubs,setClubs]=useState([]);
  const [clubMembers,setClubMembers]=useState([]);
  const [profile,setProfile]=useState(null);
  const [directory,setDirectory]=useState([]);
  const [tagList,setTagList]=useState([]);
  const [message,setMessage]=useState("");
  const [tab,setTab]=useState("home");
  const [detail,setDetail]=useState(null);
  const [adminOpen,setAdminOpen]=useState(false);
  const [anchor,setAnchor]=useState("");
  const [busy,setBusy]=useState(true);
  // This account's login ID, read from the signed-in session (undefined until known, null if none yet).
  const [loginId,setLoginId]=useState(undefined);

  useEffect(()=>{
    if(!supabase) return;
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>setLoginId(loginIdOf(session?.user)));
    return ()=>subscription.unsubscribe();
  },[]);

  useEffect(()=>{(async()=>{
    if(!supabase){setBusy(false);return;}
    const {data:{session}}=await supabase.auth.getSession();
    const uid=session?.user?.id;
    if(uid){
      const member=await loadProfile(uid);
      if(member){setUserId(uid);await loadAll(uid);}
    }
    setBusy(false);
  })();},[]);

  useEffect(()=>{
    if(anchor){document.getElementById(anchor)?.scrollIntoView({block:"start"});setAnchor("");}
    else window.scrollTo(0,0);
  },[adminOpen,detail,tab]);

  async function loadAll(uid){
    await Promise.all([loadClubs(),loadDirectory(),loadTags()]);
  }

  async function loadClubs(){
    const [c,m]=await Promise.all([
      supabase.from("clubs").select(CLUB_COLUMNS).eq("hidden",false).order("updated_at",{ascending:false}),
      supabase.from("club_members").select("club_id,member_id,is_admin,created_at").order("created_at",{ascending:true})
    ]);
    if(c.error||m.error){setMessage("クラブを読み込めませんでした。");return null;}
    // Photos live in a members-only bucket; show them through short-lived signed links.
    const list=c.data||[];
    const paths=list.map(x=>x.image_url).filter(u=>u&&!/^https?:\/\//i.test(u));
    const signed={};
    if(paths.length){
      const {data}=await supabase.storage.from(CLUB_IMAGE_BUCKET).createSignedUrls(paths,60*60*6);
      for(const row of data||[]) if(row.signedUrl) signed[row.path]=row.signedUrl;
    }
    const withImages=list.map(x=>({...x,imageSrc:/^https?:\/\//i.test(x.image_url||"")?x.image_url:(signed[x.image_url]||"")}));
    setClubs(withImages); setClubMembers(m.data||[]);
    return withImages;
  }

  async function loadProfile(uid){
    const {data}=await supabase.from("members").select("*").eq("id",uid).maybeSingle();
    setProfile(data||null);
    return data;
  }

  async function loadTags(){
    const {data}=await supabase.from("tags").select("label,is_official");
    setTagList(data||[]);
  }

  async function loadDirectory(){
    const {data}=await supabase.from("members").select("id,name,area,bio,tags,avatar_url,is_minor,spot_districts,spot_places,contacts").eq("visible",true).neq("name","").order("updated_at",{ascending:false});
    setDirectory(data||[]);
  }

  async function saveProfile(payload){
    const {data,error}=await supabase.from("members").update({
      name:payload.name.trim(),
      area:payload.area,
      bio:payload.bio||"",
      tags:uniqueTags(payload.tags||[]).slice(0,MAX_TAGS),
      spot_districts:payload.spot_districts||[],
      spot_places:payload.spot_places||[],
      contacts:payload.contacts||[]
    }).eq("id",userId).select().single();
    if(error){setMessage(error.message?.includes("invalid_contacts")?"連絡先の入れ方を確かめてください。":error.message?.includes("invalid_places")?"場所は60文字までにしてください。":"プロフィールを保存できませんでした。");return false;}
    setProfile(data); await Promise.all([loadDirectory(),loadTags()]); setMessage(""); return true;
  }

  async function enter(){
    const code=invite.trim().toLowerCase();
    if(!code) return;
    setBusy(true); setMessage("");
    let {data:{session}}=await supabase.auth.getSession();
    if(!session){
      const {data,error}=await supabase.auth.signInAnonymously();
      if(error){setMessage("接続できませんでした。時間をおいてもう一度お試しください。");setBusy(false);return;}
      session=data.session;
    }
    const {data:member,error}=await supabase.rpc("redeem_invite",{p_code:code});
    if(error||!member?.id){setMessage("招待コードが違うか、すでに使用されています。");setBusy(false);return;}
    setProfile(member);
    setUserId(member.id);
    await loadAll(member.id);
    setBusy(false);
  }

  // Sign in from any browser with the login ID and password (SPEC 3-1).
  async function enterWithId(){
    const id=login.id.trim().toLowerCase();
    if(!id||!login.pw) return;
    setBusy(true); setMessage("");
    await signInWithId(id,login.pw,"IDかパスワードが違います。");
  }

  async function signInWithId(id,pw,wrongMessage){
    const {data,error}=await supabase.auth.signInWithPassword({email:loginEmail(id),password:pw});
    if(error){
      setBusy(false);
      setMessage(error.status===429||/rate|too many/i.test(error.message||"")?"しばらく待ってからお試しください。":wrongMessage);
      return;
    }
    const uid=data.user.id;
    const member=await loadProfile(uid);
    if(!member){await supabase.auth.signOut().catch(()=>{});setBusy(false);setMessage("このアカウントは使えなくなっています。");return;}
    setUserId(uid); setLogin({id:"",pw:""}); setRecover({id:"",year:"",month:"",pw:"",pw2:""}); setReentry({code:"",checked:false,loginId:null,newId:"",year:"",month:"",pw:"",pw2:""}); setGateMode("invite");
    await loadAll(uid);
    setBusy(false);
  }

  // 運営's re-entry code (SPEC 4-7): check the code, then a new password (and a login ID if none yet).
  async function checkReentryCode(){
    if(!reentry.code.trim()) return;
    setBusy(true); setMessage("");
    const res=await accountLogin({action:"code_check",code:reentry.code.trim()});
    setBusy(false);
    if(res.error){setMessage(res.error==="invalid_code"?"コードが違うか、使えなくなっています（24時間で切れ、1回しか使えません）。":"うまくいきませんでした。時間をおいてもう一度お試しください。");return;}
    setReentry(f=>({...f,checked:true,loginId:res.data.login_id||null}));
  }

  async function useReentryCode(){
    const f=reentry;
    const newId=f.newId.trim().toLowerCase();
    if(!f.loginId){
      if(!/^[a-z0-9]{4,20}$/.test(newId)){setMessage("ログインIDは、半角の英字と数字で4〜20文字にしてください。");return;}
      if(!f.year||!f.month){setMessage("秘密の質問の答え（年と月）を選んでください。");return;}
    }
    if(f.pw.length<8){setMessage("新しいパスワードは8文字以上にしてください。");return;}
    if(f.pw!==f.pw2){setMessage("2つのパスワードが同じではありません。");return;}
    setBusy(true); setMessage("");
    const body={action:"code_use",code:f.code.trim(),password:f.pw};
    if(!f.loginId){body.login_id=newId;body.answer=`${f.year}-${String(f.month).padStart(2,"0")}`;}
    const res=await accountLogin(body);
    if(res.error){
      setBusy(false);
      setMessage({invalid_code:"コードが使えなくなっています。運営にもう一度出してもらってください。",id_taken:"このIDはほかの人が使っています。別のIDにしてください。",invalid_id:"ログインIDは、半角の英字と数字で4〜20文字にしてください。",invalid_password:"新しいパスワードは8〜72文字にしてください。"}[res.error]||"うまくいきませんでした。時間をおいてもう一度お試しください。");
      return;
    }
    await signInWithId(res.data.login_id,f.pw,"パスワードは決まりました。「IDとパスワードでログイン」から入ってください。");
  }

  // Forgot password: login ID + secret answer → new password (SPEC 3-1; 10 wrong in a row lock it for 3 hours).
  async function recoverWithAnswer(){
    const id=recover.id.trim().toLowerCase();
    if(!id||!recover.year||!recover.month){setMessage("ログインIDと、秘密の質問の答え（年と月）を入れてください。");return;}
    if(recover.pw.length<8){setMessage("新しいパスワードは8文字以上にしてください。");return;}
    if(recover.pw!==recover.pw2){setMessage("2つのパスワードが同じではありません。");return;}
    setBusy(true); setMessage("");
    const answer=`${recover.year}-${String(recover.month).padStart(2,"0")}`;
    const {data,error}=await supabase.functions.invoke("account-login",{body:{action:"recover",login_id:id,answer,password:recover.pw}});
    if(error){
      let body={};
      try{body=await error.context.json();}catch{}
      setBusy(false);
      if(body.error==="locked"){
        const t=new Date(body.until);
        setMessage(`秘密の質問で入れるのは ${t.getMonth()+1}月${t.getDate()}日 ${t.getHours()}時${String(t.getMinutes()).padStart(2,"0")}分 からです。急ぐときは運営に連絡してください。`);
      }else if(body.error==="invalid_password") setMessage("新しいパスワードは8〜72文字にしてください。");
      else if(body.error==="wrong") setMessage("IDか答えが違います。10回続けて間違えると、3時間はこの方法で入れなくなります。");
      else setMessage("うまくいきませんでした。時間をおいてもう一度お試しください。");
      return;
    }
    await signInWithId(id,recover.pw,"パスワードは変わりました。「IDとパスワードでログイン」から入ってください。");
  }

  async function logout(){
    const text=loginId
      ? `ログアウトします。またログインID「${loginId}」とパスワードで入れます（別のブラウザでも入れます）。よろしいですか？`
      : "ログアウトすると、この端末からは同じアカウントに戻れなくなります。本当にログアウトしますか？";
    if(!window.confirm(text)) return;
    await signOutAndReset();
  }

  // Also used after 退会: the account is already gone, so the sign-out only clears this device.
  async function signOutAndReset(){
    await supabase.auth.signOut().catch(()=>{});
    setUserId(""); setClubs([]); setClubMembers([]); setProfile(null); setDirectory([]); setInvite(""); setTab("home"); setDetail(null); setAdminOpen(false); setMessage("");
  }

  function go(nextTab,nextAnchor=""){
    setAnchor(nextAnchor);
    setDetail(null); setAdminOpen(false); setTab(nextTab);
  }

  const tagOptions=useMemo(()=>{
    const uses={};
    for(const m of directory) for(const t of m.tags||[]) uses[t]=(uses[t]||0)+1;
    return [...tagList].sort((a,b)=>Number(b.is_official)-Number(a.is_official)||(uses[b.label]||0)-(uses[a.label]||0)||a.label.localeCompare(b.label,"ja")).map(t=>t.label);
  },[tagList,directory]);

  const others=useMemo(()=>directory.filter(x=>x.id!==userId).map(toPerson),[directory,userId]);

  const peopleById=useMemo(()=>Object.fromEntries(directory.map(x=>[x.id,toPerson(x)])),[directory]);
  // Members shown for a club: only profiles the viewer can see (visible, with a name).
  const membersOf=clubId=>clubMembers.filter(m=>m.club_id===clubId&&peopleById[m.member_id]).map(m=>({...m,person:peopleById[m.member_id]})).sort((a,b)=>Number(b.is_admin)-Number(a.is_admin));
  const isMemberOf=clubId=>clubMembers.some(m=>m.club_id===clubId&&m.member_id===userId);

  const canEditClub=clubId=>profile?.role==="admin"||clubMembers.some(m=>m.club_id===clubId&&m.member_id===userId&&m.is_admin);

  async function joinClub(clubId){
    const {error}=await supabase.rpc("join_club",{p_club:clubId});
    if(error) return error.message?.includes("adults_only")?"このクラブは大人のみです。":"所属できませんでした。時間をおいてもう一度お試しください。";
    await loadClubs(); return "";
  }

  async function leaveClub(clubId){
    const {error}=await supabase.rpc("leave_club",{p_club:clubId});
    if(error) return "やめられませんでした。時間をおいてもう一度お試しください。";
    await loadClubs(); return "";
  }

  const ctx={others,clubs,clubMembers,membersOf,isMemberOf,canEditClub,joinClub,leaveClub,userId,profile,reloadClubs:loadClubs,openDetail:setDetail,go};

  if(!supabaseConfigured){
    return <main className="gate">
      <section className="gateCard">
        <h2>設定が必要です</h2>
        <p>環境変数 NEXT_PUBLIC_SUPABASE_URL と NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY を設定してください。</p>
      </section>
    </main>;
  }

  if(!userId){
    return <main className="gate gatePop">
      <Confetti/>
      <section className="gateInner">
        <h1 className="gateLogo">SAIKAI<span>AWAITS</span></h1>
        <p className="gateTagline"><span>ここで会おう。</span><span>ここから探そう。</span></p>
        {gateMode==="invite"
          ? <form className="gateCode" onSubmit={e=>{e.preventDefault();enter();}}>
              <label htmlFor="invite">招待コード</label>
              <input id="invite" value={invite} onChange={e=>setInvite(e.target.value)} placeholder="saikai-xxxx" autoComplete="off" autoFocus/>
              <button disabled={busy||!invite.trim()}>{busy?"確認中…":"入る"}</button>
              {message&&<div className="gateMessage" role="alert">{message}</div>}
            </form>
          : gateMode==="code"
          ? <form className="gateCode" onSubmit={e=>{e.preventDefault();reentry.checked?useReentryCode():checkReentryCode();}}>
              <b className="gateFormTitle">運営からもらったコードで入る</b>
              <label htmlFor="reCode">入り直し用のコード</label>
              <input id="reCode" value={reentry.code} onChange={e=>setReentry(f=>({...f,code:e.target.value,checked:false}))} placeholder="XXXX-XXXX-XXXX" autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus/>
              {reentry.checked&&(reentry.loginId
                ? <p className="gateHint">あなたのログインID：<b>{reentry.loginId}</b>　新しいパスワードを決めてください。</p>
                : <>
                    <p className="gateHint">まだログインIDがありません。ここで決めてください。ほかの人には見えません。</p>
                    <label htmlFor="reId">ログインID（半角の英字と数字で4〜20文字）</label>
                    <input id="reId" name="username" value={reentry.newId} onChange={e=>setReentry(f=>({...f,newId:e.target.value}))} autoComplete="username" autoCapitalize="none" spellCheck={false}/>
                    <label>秘密の質問：あなたが西海市に初めて来た年月は？</label>
                    <div className="gateAnswer">
                      <select value={reentry.year} onChange={e=>setReentry(f=>({...f,year:e.target.value}))} aria-label="年"><option value="">年</option>{answerYears().map(y=><option key={y} value={y}>{y}年</option>)}</select>
                      <select value={reentry.month} onChange={e=>setReentry(f=>({...f,month:e.target.value}))} aria-label="月"><option value="">月</option>{Array.from({length:12},(_,k)=><option key={k+1} value={k+1}>{k+1}月</option>)}</select>
                    </div>
                    <small className="gateHint">西海市生まれの人は生まれた年月、住んでいない人は初めて訪れた年月です。</small>
                  </>)}
              {reentry.checked&&<>
                {reentry.loginId&&<input type="text" name="username" value={reentry.loginId} autoComplete="username" readOnly hidden/>}
                <label htmlFor="rePw">新しいパスワード（8文字以上）</label>
                <input id="rePw" type="password" value={reentry.pw} onChange={e=>setReentry(f=>({...f,pw:e.target.value}))} autoComplete="new-password"/>
                <label htmlFor="rePw2">新しいパスワード（確認のため、もう一度）</label>
                <input id="rePw2" type="password" value={reentry.pw2} onChange={e=>setReentry(f=>({...f,pw2:e.target.value}))} autoComplete="new-password"/>
              </>}
              <button disabled={busy||!reentry.code.trim()}>{busy?"確認中…":reentry.checked?"決めて入る":"次へ"}</button>
              {message&&<div className="gateMessage" role="alert">{message}</div>}
            </form>
          : gateMode==="recover"
          ? <form className="gateCode" onSubmit={e=>{e.preventDefault();recoverWithAnswer();}}>
              <b className="gateFormTitle">パスワードを決め直す</b>
              <label htmlFor="recId">ログインID</label>
              <input id="recId" name="username" value={recover.id} onChange={e=>setRecover(f=>({...f,id:e.target.value}))} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus/>
              <label>秘密の質問：あなたが西海市に初めて来た年月は？</label>
              <div className="gateAnswer">
                <select value={recover.year} onChange={e=>setRecover(f=>({...f,year:e.target.value}))} aria-label="年"><option value="">年</option>{answerYears().map(y=><option key={y} value={y}>{y}年</option>)}</select>
                <select value={recover.month} onChange={e=>setRecover(f=>({...f,month:e.target.value}))} aria-label="月"><option value="">月</option>{Array.from({length:12},(_,k)=><option key={k+1} value={k+1}>{k+1}月</option>)}</select>
              </div>
              <small className="gateHint">西海市生まれの人は生まれた年月、住んでいない人は初めて訪れた年月です。</small>
              <label htmlFor="recPw">新しいパスワード（8文字以上）</label>
              <input id="recPw" type="password" value={recover.pw} onChange={e=>setRecover(f=>({...f,pw:e.target.value}))} autoComplete="new-password"/>
              <label htmlFor="recPw2">新しいパスワード（確認のため、もう一度）</label>
              <input id="recPw2" type="password" value={recover.pw2} onChange={e=>setRecover(f=>({...f,pw2:e.target.value}))} autoComplete="new-password"/>
              <button disabled={busy}>{busy?"確認中…":"決め直して入る"}</button>
              {message&&<div className="gateMessage" role="alert">{message}</div>}
            </form>
          : <form className="gateCode" onSubmit={e=>{e.preventDefault();enterWithId();}}>
              <label htmlFor="loginId">ログインID</label>
              <input id="loginId" name="username" value={login.id} onChange={e=>setLogin(l=>({...l,id:e.target.value}))} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus/>
              <label htmlFor="loginPw">パスワード</label>
              <input id="loginPw" name="password" type="password" value={login.pw} onChange={e=>setLogin(l=>({...l,pw:e.target.value}))} autoComplete="current-password"/>
              <button disabled={busy||!login.id.trim()||!login.pw}>{busy?"確認中…":"ログイン"}</button>
              {message&&<div className="gateMessage" role="alert">{message}</div>}
            </form>}
        {gateMode==="login"&&<button type="button" className="gateSwitch" onClick={()=>{setMessage("");setRecover(f=>({...f,id:login.id}));setGateMode("recover");}}>パスワードを忘れた方</button>}
        {gateMode==="recover"&&<button type="button" className="gateSwitch" onClick={()=>{setMessage("");setGateMode("code");}}>運営からコードをもらった方</button>}
        {(gateMode==="recover"||gateMode==="code")&&<button type="button" className="gateSwitch" onClick={()=>{setMessage("");setGateMode("login");}}>IDとパスワードでログイン</button>}
        <button type="button" className="gateSwitch" onClick={()=>{setMessage("");setGateMode(m=>m==="invite"?"login":"invite");}}>
          {gateMode==="invite"?"IDとパスワードでログイン":"招待コードで入る（はじめての方）"}
        </button>
        <LegalLinks/>
      </section>
    </main>;
  }

  // SPEC v0.4 3-1: right after the invite code, the login ID must be registered before anything else.
  if(profile && loginId===null){
    return <main className="appStage"><section className="app">
      <LoginSetup onDone={id=>setLoginId(id)}/>
    </section></main>;
  }

  if(profile && !profile.name){
    return <main className="appStage"><section className="app">
      <div className="popPage popScreen">
        <Confetti/>
        <div className="popStack">
          <h1 className="popName">あなたのことを、少しだけ。</h1>
          <ProfileForm saveProfile={saveProfile} minor={!!profile?.is_minor} tagOptions={tagOptions} submitLabel="SAIKAI AWAITS をはじめる"/>
          {message&&<p className="popWarn" role="alert">{message}</p>}
        </div>
      </div>
    </section></main>;
  }

  return <main className="appStage">
    <section className="app">
      {adminOpen ? <Admin onBack={()=>setAdminOpen(false)} onChanged={()=>Promise.all([loadAll(userId),loadProfile(userId)])} selfId={userId}/>
      : detail ? <DetailView key={(detail.kind||"")+(detail.item?.id||"")} detail={detail} onBack={()=>setDetail(null)} ctx={ctx}/>
      : <>
        {tab==="home"&&<Home ctx={ctx} profile={profile} others={others}/>}
        {tab==="people"&&<People ctx={ctx} others={others}/>}
        {tab==="community"&&<Community ctx={ctx}/>}
        {tab==="videos"&&<Videos ctx={ctx}/>}
        {tab==="me"&&<Me loginId={loginId} ctx={ctx} tagOptions={tagOptions} logout={logout} afterWithdraw={signOutAndReset} openAdmin={()=>setAdminOpen(true)} profile={profile} saveProfile={saveProfile} message={message}/>}
      </>}
      <nav className="bottomNav" aria-label="メインメニュー">
        {navItems.map(([id,label,icon])=><button key={id} className={!adminOpen&&tab===id?"active":""} aria-current={!adminOpen&&!detail&&tab===id?"page":undefined} onClick={()=>go(id)}>
          <span className="navIcon" aria-hidden="true">{icon}</span><span>{label}</span>
        </button>)}
      </nav>
    </section>
  </main>;
}

// ---------------------------------------------------------------------------
// Club videos (SPEC v0.2 4-8). Video only, no text. Seen only by the club's members and 運営,
// gone after 24 hours. Step 3: posting. The list of videos comes in the next step.
// ---------------------------------------------------------------------------

const VIDEO_BUCKET="club-videos";
const VIDEO_TYPES={"video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov"};
const MAX_VIDEO_BYTES=15*1024*1024;
const MAX_VIDEO_SECONDS=15;

function videoDuration(file){
  return new Promise(resolve=>{
    const url=URL.createObjectURL(file);
    const v=document.createElement("video");
    v.preload="metadata"; v.muted=true;
    const done=d=>{URL.revokeObjectURL(url);resolve(d);};
    v.onloadedmetadata=()=>done(Number.isFinite(v.duration)?v.duration:null);
    v.onerror=()=>done(null);
    v.src=url;
  });
}

// Live (under 24 hours) videos of the given clubs, oldest first. The database only returns
// videos of clubs the viewer belongs to (運営 gets all; we still filter to the clubs asked for).
function useClubVideos(clubIds,refresh=0){
  const key=clubIds.join(",")+"#"+refresh;
  const [videos,setVideos]=useState(null);
  useEffect(()=>{
    let alive=true;
    (async()=>{
      if(!clubIds.length){setVideos([]);return;}
      const {data,error}=await supabase.from("club_videos").select("id,club_id,member_id,path,created_at,expires_at")
        .in("club_id",clubIds).gt("expires_at",new Date().toISOString()).order("created_at",{ascending:true});
      if(alive) setVideos(error?[]:data||[]);
    })();
    return ()=>{alive=false;};
  },[key]);
  return videos;
}

function timeLeft(expiresAt){
  const ms=new Date(expiresAt)-Date.now();
  if(ms<=0) return "まもなく消えます";
  const h=Math.floor(ms/3600000);
  return h>=1?`あと${h}時間`:`あと${Math.max(1,Math.ceil(ms/60000))}分`;
}

// Full-screen player for one club's videos. Links expire with the video (at most 1 hour).
function VideoPlayer({club,videos:initial,ctx,onClose,onDeleted}){
  const {others,userId,canEditClub}=ctx;
  const [videos,setVideos]=useState(initial);
  const [i,setI]=useState(0);
  const [deleting,setDeleting]=useState(false);
  const [delError,setDelError]=useState("");
  const [src,setSrc]=useState("");
  const [failed,setFailed]=useState(false);
  const [gone,setGone]=useState(false);
  const v=videos[Math.min(i,videos.length-1)];
  // Poster, club admin or 運営 (canEditClub covers the last two). The database checks again.
  const canDelete=v&&(v.member_id===userId||canEditClub(club.id));
  const who=v.member_id===userId?"あなた":others.find(p=>p.id===v.member_id)?.name||"メンバー";

  useEffect(()=>{
    let alive=true;
    setSrc(""); setFailed(false); setGone(false);
    const secs=Math.floor((new Date(v.expires_at)-Date.now())/1000);
    if(secs<=0){setGone(true);return;}
    supabase.storage.from(VIDEO_BUCKET).createSignedUrl(v.path,Math.min(secs,3600)).then(({data,error})=>{
      if(!alive) return;
      if(error||!data?.signedUrl) setGone(true); else setSrc(data.signedUrl);
    });
    return ()=>{alive=false;};
  },[v.id]);

  useEffect(()=>{
    const onKey=e=>{if(e.key==="Escape")onClose();};
    window.addEventListener("keydown",onKey);
    return ()=>window.removeEventListener("keydown",onKey);
  },[onClose]);

  const next=()=>{if(i<videos.length-1)setI(i+1);else onClose();};
  const prev=()=>{if(i>0)setI(i-1);};

  async function remove(){
    if(deleting||!window.confirm("この動画を消しますか？元に戻せません。")) return;
    setDeleting(true); setDelError("");
    const {error}=await supabase.rpc("delete_club_video",{p_id:v.id});
    setDeleting(false);
    if(error){setDelError("消せませんでした。時間をおいてもう一度お試しください。");return;}
    onDeleted?.();
    const rest=videos.filter(x=>x.id!==v.id);
    if(!rest.length){onClose();return;}
    setVideos(rest); setI(Math.min(i,rest.length-1));
  }

  return <div className="videoPlayer" role="dialog" aria-modal="true" aria-label={`${club.name}の動画`}>
    <div className="videoBars" aria-hidden="true">{videos.map((x,k)=><i key={x.id} className={k<i?"done":k===i?"now":""}/>)}</div>
    <header className="videoHead">
      <div><b>{club.name}</b><small>{who} · {timeLeft(v.expires_at)} · {i+1} / {videos.length}</small></div>
      <button onClick={onClose} aria-label="閉じる">×</button>
    </header>
    <div className="videoStage">
      {gone ? <p className="videoMsg">この動画は見られなくなりました。</p>
       : failed ? <p className="videoMsg">この端末では再生できません。</p>
       : src ? <video key={v.id} src={src} autoPlay playsInline controls onEnded={next} onError={()=>setFailed(true)}/>
       : <p className="videoMsg">読み込み中…</p>}
    </div>
    {delError&&<p className="videoMsg" role="alert">{delError}</p>}
    <footer className="videoNav">
      <button onClick={prev} disabled={i===0}>‹ 前へ</button>
      {canDelete&&<button className="videoDelete" onClick={remove} disabled={deleting}>{deleting?"消しています…":"この動画を消す"}</button>}
      <button onClick={next}>{i<videos.length-1?"次へ ›":"閉じる"}</button>
    </footer>
  </div>;
}

function Videos({ctx}){
  const {clubs,clubMembers,userId,go}=ctx;
  const [posting,setPosting]=useState(false);
  const [notice,setNotice]=useState("");
  const myClubs=clubs.filter(c=>clubMembers.some(m=>m.club_id===c.id&&m.member_id===userId));
  const [reload,setReload]=useState(0);
  const videos=useClubVideos(myClubs.map(c=>c.id),reload);
  const [playing,setPlaying]=useState(null);
  const groups=myClubs.map(c=>({club:c,list:(videos||[]).filter(v=>v.club_id===c.id)}))
    .filter(g=>g.list.length)
    .sort((a,b)=>new Date(b.list[b.list.length-1].created_at)-new Date(a.list[a.list.length-1].created_at));

  if(posting) return <VideoPost clubs={myClubs} userId={userId} onBack={()=>setPosting(false)} onPosted={()=>{setPosting(false);setReload(x=>x+1);setNotice("投稿しました。24時間後に消えます。");}}/>;

  return <div className="popPage popScreen">
    <Confetti/>
    <div className="popStack">
      <h1 className="popName">動画</h1>
      <p className="popNote">所属しているクラブの中だけで見られる動画です。投稿から24時間で消えます。</p>
      {notice&&<p className="popWarn" role="status">{notice}</p>}
      {myClubs.length
        ? <button className="popBtn" onClick={()=>{setNotice("");setPosting(true);}}>＋ 動画を投稿する</button>
        : <section className="popCard popEmptyCard">
            <p>クラブに所属すると、動画を投稿できます。</p>
            <button className="popSmallBtn" onClick={()=>go("community")}>クラブを見る</button>
          </section>}
      {videos===null ? <p className="popEmpty">読み込み中…</p>
       : groups.length ? <div className="videoRings" aria-label="動画のあるクラブ">
          {groups.map(({club,list})=><button key={club.id} className="videoRing" onClick={()=>setPlaying(club.id)}>
            <ClubCover club={club} className="videoRingCover"/>
            <span>{club.name}</span>
            <small>{list.length}本</small>
          </button>)}
        </div>
       : myClubs.length ? <p className="popEmpty">24時間以内の動画はありません。</p> : null}
    </div>
    {playing&&(()=>{const g=groups.find(x=>x.club.id===playing);return g&&<VideoPlayer club={g.club} videos={g.list} ctx={ctx} onClose={()=>setPlaying(null)} onDeleted={()=>setReload(x=>x+1)}/>;})()}
  </div>;
}

function VideoPost({clubs,userId,onBack,onPosted}){
  const [clubId,setClubId]=useState(clubs.length===1?clubs[0].id:"");
  const [file,setFile]=useState(null);
  const [preview,setPreview]=useState("");
  const [checking,setChecking]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");

  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);

  async function pick(e){
    const f=e.target.files?.[0];
    e.target.value="";
    if(!f) return;
    setError(""); setFile(null); setPreview("");
    if(!VIDEO_TYPES[f.type]){setError("動画を選んでください（mp4・webm・mov）。");return;}
    if(f.size>MAX_VIDEO_BYTES){setError("15MBまでの動画を選んでください。");return;}
    setChecking(true);
    const d=await videoDuration(f);
    setChecking(false);
    if(d===null){setError("この動画は読み込めませんでした。別の動画を選んでください。");return;}
    if(d>=MAX_VIDEO_SECONDS+1){setError("15秒までの動画を選んでください。");return;}
    setFile(f); setPreview(URL.createObjectURL(f));
  }

  async function submit(){
    if(!clubId||!file||busy) return;
    setBusy(true); setError("");
    const path=`${clubId}/${userId}/${Date.now()}-${Math.random().toString(36).slice(2,8)}.${VIDEO_TYPES[file.type]}`;
    const {error:upErr}=await supabase.storage.from(VIDEO_BUCKET).upload(path,file,{contentType:file.type});
    if(upErr){setBusy(false);setError("動画を送れませんでした。通信のよい場所で、もう一度お試しください。");return;}
    const {error:insErr}=await supabase.from("club_videos").insert({club_id:clubId,path});
    setBusy(false);
    if(insErr){setError("投稿できませんでした。時間をおいてもう一度お試しください。");return;}
    onPosted();
  }

  return <div className="popPage popScreen">
    <Confetti/>
    <header className="popTopBar"><button onClick={onBack} aria-label="戻る">‹</button></header>
    <div className="popStack">
      <h1 className="popName">動画を投稿する</h1>

      <section className="popCard">
        <h2>1. 投稿するクラブ</h2>
        <div className="popChoice wrap" role="radiogroup" aria-label="投稿するクラブ">
          {clubs.map(c=><button key={c.id} role="radio" aria-checked={clubId===c.id} className={clubId===c.id?"on":""} onClick={()=>setClubId(c.id)}>{c.name}</button>)}
        </div>
      </section>

      <section className="popCard">
        <h2>2. 動画<small>15秒・15MBまで</small></h2>
        <label className="popSmallBtn">{checking?"確かめています…":file?"動画を選び直す":"動画を撮る・選ぶ"}<input type="file" accept="video/mp4,video/webm,video/quicktime" onChange={pick} disabled={checking||busy} hidden/></label>
        {preview&&<video className="videoPreview" src={preview} controls playsInline muted/>}
      </section>

      <p className="popWarn">クラブのメンバーが見ます。映る人の了解を取ってから投稿してください。</p>
      {error&&<p className="popWarn" role="alert">{error}</p>}
      <button className="popBtn" disabled={!clubId||!file||busy||checking} onClick={submit}>{busy?"投稿しています…":"投稿する"}</button>
    </div>
  </div>;
}

// Pop confetti backdrop (new design, docs/mockups/redesign-v1.html).
function Confetti(){
  return <svg className="confetti" viewBox="0 0 400 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect x="28" y="60" width="40" height="11" rx="5.5" fill="#ff4f9a" transform="rotate(-24 48 65)"/>
    <circle cx="350" cy="90" r="12" fill="#ffcf2e"/>
    <rect x="300" y="170" width="32" height="10" rx="5" fill="#1fb57a" transform="rotate(30 316 175)"/>
    <circle cx="80" cy="190" r="7" fill="#0d2b4e"/>
    <path d="M70 690 l12 -24 l12 24 z" fill="#ffcf2e"/>
    <circle cx="340" cy="700" r="16" fill="none" stroke="#ff4f9a" strokeWidth="6"/>
    <rect x="36" y="590" width="36" height="10" rx="5" fill="#0d2b4e" transform="rotate(14 54 595)"/>
    <rect x="322" y="580" width="10" height="36" rx="5" fill="#1fb57a" transform="rotate(20 327 598)"/>
    <path d="M330 330 l10 -20 l10 20 z" fill="#ff4f9a"/>
    <rect x="20" y="420" width="10" height="30" rx="5" fill="#ffcf2e" transform="rotate(-18 25 435)"/>
  </svg>;
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

function Home({ctx,profile,others}){
  const {clubs,clubMembers,membersOf,isMemberOf,openDetail,go,userId}=ctx;
  const myTags=(profile?.tags||[]).map(normTag);
  const shared=p=>p.rawTags.filter(t=>myTags.includes(normTag(t))).length;
  const person=[...others].sort((a,b)=>shared(b)-shared(a))[0];
  const myDistrict=profile?.area||"";

  const nearby=myDistrict?clubs.filter(c=>c.district===myDistrict):[];
  // Recommended: clubs I am not in, with more like-minded members first, then bigger clubs.
  const likeMinded=c=>membersOf(c.id).filter(m=>m.member_id!==userId&&shared(m.person)>0).length;
  const recommended=clubs.filter(c=>!isMemberOf(c.id))
    .map(c=>({c,score:likeMinded(c),size:membersOf(c.id).length}))
    .sort((a,b)=>b.score-a.score||b.size-a.size)
    .slice(0,6).map(x=>x.c);
  const mine=clubMembers.filter(m=>m.member_id===userId).map(m=>clubs.find(c=>c.id===m.club_id)).filter(Boolean);
  const newClub=()=>openDetail({kind:"clubForm",item:null});

  return <div className="popPage popScreen">
    <Confetti/>
    <div className="popStack">
      <header className="popHello">
        <span className="popLogoSmall">SAIKAI<b>AWAITS</b></span>
        <h1>こんにちは、{profile?.name||"メンバー"}さん</h1>
      </header>

      <div className="popSecRow"><h2 className="popSecHead">近くのクラブ{myDistrict&&<small>{myDistrict}</small>}</h2><button className="popLinkBtn" onClick={()=>openDetail({kind:"nearby",item:null})}>場所から探す 〉</button></div>
      {nearby.length
        ? <div className="popSwipe" tabIndex={0} aria-label="近くのクラブ（横にスワイプ）">{nearby.map(c=><ClubCard key={c.id} club={c} ctx={ctx} compact/>)}</div>
        : <div className="popCard popEmptyCard">
            <p>{myDistrict?"この地区のクラブは、まだありません。つくってみませんか？":"プロフィールで地区を選ぶと、近くのクラブが出ます。"}</p>
            {myDistrict&&<button className="popSmallBtn" onClick={newClub}>＋ クラブをつくる</button>}
          </div>}

      <h2 className="popSecHead">おすすめのクラブ</h2>
      {recommended.length
        ? <div className="popSwipe" tabIndex={0} aria-label="おすすめのクラブ（横にスワイプ）">{recommended.map(c=><ClubCard key={c.id} club={c} ctx={ctx} compact/>)}</div>
        : <p className="popEmpty">いまおすすめできるクラブはありません。</p>}
      <button className="popLinkBtn" onClick={()=>go("community")}>クラブをすべて見る 〉</button>

      {person&&<>
        <h2 className="popSecHead">気の合いそうな人</h2>
        <button className="popPerson" onClick={()=>openDetail({kind:"person",item:person})}>
          <Avatar person={person} size={56}/>
          <span>
            <b>{person.name}{person.minor&&<MinorBadge/>}</b>
            <small>{person.area}</small>
            <span className="popMiniChips">{person.tags.slice(0,3).map(t=><i key={t}>{t}</i>)}</span>
          </span>
        </button>
      </>}

      {mine.length>0&&<>
        <h2 className="popSecHead">所属中のクラブ</h2>
        <div className="popMiniChips popMine">{mine.map(c=><button key={c.id} onClick={()=>openDetail({kind:"club",item:c})}>{c.name}</button>)}</div>
      </>}
    </div>
  </div>;
}

function ClubCard({club,ctx,compact}){
  const {membersOf,isMemberOf,openDetail}=ctx;
  return <button className={"popClubCard"+(compact?" compact":"")} onClick={()=>openDetail({kind:"club",item:club})}>
    <ClubCover club={club} className="popClubCover"/>
    <span className="popClubBody">
      <b>{club.name}</b>
      <small>{club.district||"地区未設定"} · {membersOf(club.id).length}人{isMemberOf(club.id)?" · 所属中":""}</small>
      {!compact&&club.activity&&<span className="popClubText">{club.activity}</span>}
      <span className="popMiniChips">
        <i className={club.is_paid?"hot":"ok"}>{club.is_paid?"有料":"無料"}</i>
        {club.minors_ok&&<i className="ok">未成年OK</i>}
      </span>
    </span>
  </button>;
}

const CONTACT_TYPES=[["line","LINE"],["instagram","Instagram"],["x","X"],["facebook","Facebook"],["email","メール"],["url","その他のリンク"]];
const CONTACT_LABELS=Object.fromEntries(CONTACT_TYPES);
const CONTACT_PLACEHOLDERS={line:"LINE ID",instagram:"@ユーザー名",x:"@ユーザー名",facebook:"ユーザー名 または https://…",email:"name@example.com",url:"https://…"};
const MAX_PLACES=3;
const MAX_CONTACTS=5;

// Turns a contact into a safe link; LINE IDs stay plain text.
function personContactHref({type,value=""}){
  const v=value.trim();
  const id=v.replace(/^@/,"");
  const safeId=/^[A-Za-z0-9._-]{1,60}$/.test(id);
  if(type==="instagram") return /^https:\/\/(www\.)?instagram\.com\//i.test(v)?v:safeId?`https://www.instagram.com/${id}/`:"";
  if(type==="x") return /^https:\/\/(www\.)?(x|twitter)\.com\//i.test(v)?v:safeId?`https://x.com/${id}`:"";
  if(type==="facebook") return /^https:\/\/(www\.)?facebook\.com\//i.test(v)?v:safeId?`https://www.facebook.com/${id}`:"";
  if(type==="email") return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v)?`mailto:${v}`:"";
  if(type==="url") return /^https?:\/\//i.test(v)?v:"";
  return "";
}

function PopAvatar({person,size=96}){
  if(person?.avatar) return <img className="popAvatar" src={person.avatar} alt="" style={{width:size,height:size}}/>;
  return <span className="popAvatar" aria-hidden="true" style={{width:size,height:size,fontSize:size*.42,background:AVATAR_COLORS[hashOf(person?.id||person?.name||"")%AVATAR_COLORS.length]}}>{(person?.name||"?").slice(0,1)}</span>;
}

// Personal page (new design). Used for other people and for "My page".
function PersonPage({person,ctx,onBack,top,bottom}){
  const {clubs,clubMembers,openDetail}=ctx;
  const myClubs=clubMembers.filter(m=>m.member_id===person.id).map(m=>clubs.find(c=>c.id===m.club_id)).filter(Boolean);
  const showPrivate=!person.minor; // SPEC 5: minors have no spots or contacts
  const contacts=showPrivate?person.contacts:[];
  const spots=showPrivate?[...person.spotDistricts,...person.spotPlaces]:[];

  return <div className="popPage popScreen">
    <Confetti/>
    {onBack&&<header className="popTopBar"><button onClick={onBack} aria-label="戻る">‹</button></header>}
    <div className="popStack">
      {top}
      <div className="popHero">
        <PopAvatar person={person}/>
        <h1 className="popName">{person.name}{person.minor&&<MinorBadge/>}</h1>
        <p className="popSub">{person.area||"地区未設定"}</p>
        {person.rawTags.length>0&&<div className="popTagChips">{person.rawTags.map(t=><span key={t}>{t}</span>)}</div>}
      </div>

      {contacts.map((c,i)=>{
        const href=personContactHref(c);
        const label=CONTACT_LABELS[c.type]||"連絡先";
        return href
          ? <a key={i} className="popLink" href={href} target="_blank" rel="noopener noreferrer">{label}<small>{c.value}</small></a>
          : <div key={i} className="popLink static">{label}<small>{c.type==="line"?`ID: ${c.value}`:c.value}</small></div>;
      })}

      {spots.length>0&&<section className="popCard"><h2>よくいる場所</h2><p>{spots.join(" ・ ")}</p></section>}

      <section className="popCard">
        <h2>所属クラブ</h2>
        {myClubs.length
          ? <div className="popMiniChips popMine">{myClubs.map(c=><button key={c.id} onClick={()=>openDetail({kind:"club",item:c})}>{c.name}</button>)}</div>
          : <p className="popMuted">まだ所属しているクラブはありません。</p>}
      </section>

      {person.bio&&<section className="popCard"><h2>ひとこと</h2><p>{person.bio}</p></section>}
      {bottom}
    </div>
  </div>;
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

function PersonButton({person:p,openDetail,note}){
  return <button className="popPerson" onClick={()=>openDetail({kind:"person",item:p})}>
    <Avatar person={p} size={56}/>
    <span>
      <b>{p.name}{p.minor&&<MinorBadge/>}</b>
      <small>{p.area}</small>
      {note?<small className="popCommon">{note}</small>:<span className="popMiniChips">{p.tags.slice(0,4).map(t=><i key={t}>{t}</i>)}</span>}
    </span>
  </button>;
}

function People({ctx,others}){
  const {openDetail,profile,clubs,clubMembers,userId}=ctx;
  const [q,setQ]=useState("");
  const [category,setCategory]=useState("all");
  const [tagFilter,setTagFilter]=useState("");

  // SPEC 4-3 / 5: adults do not see minors in "similar people" or in the commonality counts.
  const pool=profile?.is_minor?others:others.filter(p=>!p.minor);
  const myTags=uniqueTags(profile?.tags||[]);
  const myTagKeys=new Set(myTags.map(normTag));
  const myClubIds=new Set(clubMembers.filter(m=>m.member_id===userId).map(m=>m.club_id));
  const hasTag=(p,t)=>p.rawTags.some(x=>normTag(x)===normTag(t));
  const common=myTags.map(t=>[t,pool.filter(p=>hasTag(p,t)).length]).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]);
  const similar=pool.map(p=>{
    const tags=p.rawTags.filter(t=>myTagKeys.has(normTag(t)));
    const shared=clubMembers.filter(m=>m.member_id===p.id&&myClubIds.has(m.club_id)).map(m=>clubs.find(c=>c.id===m.club_id)?.name).filter(Boolean);
    return {p,score:tags.length+shared.length,common:[...tags,...shared]};
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,10);

  const base=tagFilter?pool.filter(p=>hasTag(p,tagFilter)):others;
  const matched=base.filter(x=>[x.name,x.area,x.bio,...x.rawTags].join(" ").toLowerCase().includes(q.trim().toLowerCase()));
  const counts=Object.fromEntries([...PEOPLE_CATEGORIES,"その他"].map(c=>[c,matched.filter(p=>personCategories(p).includes(c)).length]));
  const shown=category==="all"?matched:matched.filter(p=>personCategories(p).includes(category));

  return <div className="popPage popScreen">
    <Confetti/>
    <div className="popStack">
      <h1 className="popName">つながる</h1>
      <button className="popBtn" onClick={()=>openDetail({kind:"map",item:null})}>マップで見る</button>

      {common.length>0&&<section className="popCard">
        <h2>あなたとの共通点</h2>
        <div className="popChoice wrap" role="group" aria-label="共通点で絞り込む">
          {common.map(([t,n])=><button key={t} aria-pressed={tagFilter===t} className={tagFilter===t?"on":""} onClick={()=>setTagFilter(tagFilter===t?"":t)}>{t} {n}人</button>)}
        </div>
      </section>}

      {!tagFilter&&similar.length>0&&<>
        <h2 className="popSecHead">似た人</h2>
        <div className="popList">{similar.map(({p,common})=><PersonButton key={p.id} person={p} openDetail={openDetail} note={`共通：${common.join("・")}`}/>)}</div>
      </>}

      <h2 className="popSecHead">{tagFilter?`「${tagFilter}」の人`:"みんな"}</h2>
      {tagFilter&&<button className="popLinkBtn" onClick={()=>setTagFilter("")}>絞り込みをやめる 〉</button>}
      <input className="popSearch" value={q} onChange={e=>setQ(e.target.value)} placeholder="名前・地区・タグで探す" aria-label="メンバーを検索"/>
      <PopChoice label="カテゴリー" value={category} onChange={setCategory} options={[["all","すべて"],...[...PEOPLE_CATEGORIES,"その他"].filter(c=>counts[c]).map(c=>[c,`${c} ${counts[c]}`])]}/>
      {!others.length?<p className="popEmpty">まだ他のメンバーがいません。招待した人が参加すると、ここに表示されます。</p>:
       !shown.length?<p className="popEmpty">条件に合うメンバーが見つかりませんでした。</p>:
       <div className="popList">{shown.map(p=><PersonButton key={p.id} person={p} openDetail={openDetail}/>)}</div>}
    </div>
  </div>;
}

// "近い場所" (SPEC 4-3): clubs by district / venue, people by district / spots.
function Nearby({ctx,onBack}){
  const {clubs,others,profile,openDetail}=ctx;
  const [district,setDistrict]=useState(DISTRICTS.includes(profile?.area)?profile.area:DISTRICTS[0]);
  const [q,setQ]=useState("");
  const word=q.trim().toLowerCase();
  // SPEC 5 / client decision: adults do not see minors in "近い場所".
  const pool=profile?.is_minor?others:others.filter(p=>!p.minor);

  const clubHits=clubs.filter(c=>word?(c.venue||"").toLowerCase().includes(word):c.district===district);
  const peopleHits=pool.map(p=>{
    if(word){
      const places=p.spotPlaces.filter(x=>x.toLowerCase().includes(word));
      return places.length?{p,why:`よくいる：${places.join("・")}`}:null;
    }
    const lives=p.area===district;
    const often=p.spotDistricts.includes(district);
    if(!lives&&!often) return null;
    const places=p.spotPlaces.length?`（${p.spotPlaces.join("・")}）`:"";
    return {p,why:[lives&&"住んでいる",often&&`よくいる${places}`].filter(Boolean).join(" · ")};
  }).filter(Boolean);
  const label=word?`「${q.trim()}」`:district==="市外・西海に関わる"?"近隣市町":district;

  return <div className="popPage popScreen">
    <Confetti/>
    <header className="popTopBar"><button onClick={onBack} aria-label="戻る">‹</button></header>
    <div className="popStack">
      <h1 className="popName">近い場所</h1>
      <PopChoice label="地区" value={word?"":district} onChange={d=>{setDistrict(d);setQ("");}} options={DISTRICTS.map(d=>[d,d==="市外・西海に関わる"?"近隣市町":d])}/>
      <input className="popSearch" value={q} onChange={e=>setQ(e.target.value)} placeholder="キーワードで探す（例：大島港）" aria-label="キーワードで探す"/>

      <h2 className="popSecHead">{label}のクラブ<small>{clubHits.length}件</small></h2>
      {clubHits.length
        ? <div className="popList">{clubHits.map(c=><ClubCard key={c.id} club={c} ctx={ctx}/>)}</div>
        : <p className="popEmpty">見つかりませんでした。</p>}

      <h2 className="popSecHead">{label}の人<small>{peopleHits.length}人</small></h2>
      {peopleHits.length
        ? <div className="popList">{peopleHits.map(({p,why})=><PersonButton key={p.id} person={p} openDetail={openDetail} note={why}/>)}</div>
        : <p className="popEmpty">見つかりませんでした。</p>}
    </div>
  </div>;
}

// Mind map (SPEC 4-4). Clubs sit on their district "island", laid out roughly like Saikai's geography;
// people are placed around the clubs they belong to. The focused node (me by default) shows its links.
// Client decisions (2026-11-05): minors are shown like adults, without the minor mark on the map.
const MAP_W=360, MAP_H=470;
const ISLANDS=[
  {id:"崎戸町",label:"崎戸町",x:78,y:96,rx:52,ry:40},
  {id:"西海町",label:"西海町",x:226,y:92,rx:70,ry:50},
  {id:"大島町",label:"大島町",x:84,y:228,rx:56,ry:46},
  {id:"西彼町",label:"西彼町",x:286,y:218,rx:58,ry:66},
  {id:"大瀬戸町",label:"大瀬戸町",x:186,y:346,rx:72,ry:56},
  {id:"市外・西海に関わる",label:"近隣市町",x:302,y:420,rx:46,ry:32},
  {id:"",label:"",x:186,y:220,rx:0,ry:0}
];
const ISLAND_BY_ID=Object.fromEntries(ISLANDS.map(i=>[i.id,i]));

function spiral(i,base,step){const a=i*2.39996;const r=base+step*Math.sqrt(i);return [Math.cos(a)*r,Math.sin(a)*r];}

function MindMap({ctx,onBack}){
  const {clubs,clubMembers,others,profile,userId,openDetail}=ctx;
  const me=useMemo(()=>({...toPerson(profile||{}),id:userId}),[profile,userId]);
  const people=useMemo(()=>[me,...others],[me,others]);
  const [focus,setFocus]=useState({kind:"person",id:userId});

  const layout=useMemo(()=>{
    const pos={};
    const perIsland={};
    for(const c of clubs){
      const isl=ISLAND_BY_ID[c.district]||ISLAND_BY_ID[""];
      const i=perIsland[isl.id]=(perIsland[isl.id]??-1)+1;
      const [dx,dy]=spiral(i,i?16:0,14);
      pos["c:"+c.id]={x:isl.x+dx,y:isl.y+dy};
    }
    const loose={};
    for(const p of people){
      const mine=clubMembers.filter(m=>m.member_id===p.id).map(m=>pos["c:"+m.club_id]).filter(Boolean);
      const h=hashOf(p.id||"");
      if(mine.length){
        const cx=mine.reduce((s,q)=>s+q.x,0)/mine.length, cy=mine.reduce((s,q)=>s+q.y,0)/mine.length;
        const a=(h%360)*Math.PI/180, r=22+(h%14);
        pos["p:"+p.id]={x:cx+Math.cos(a)*r,y:cy+Math.sin(a)*r};
      }else{
        // Not in any club yet: near the edge of their home island (or the middle sea).
        const isl=ISLAND_BY_ID[p.area]||ISLAND_BY_ID[""];
        const i=loose[isl.id]=(loose[isl.id]??-1)+1;
        const a=i*2.39996+(h%10)/10, r=(isl.rx||30)*.8;
        pos["p:"+p.id]={x:isl.x+Math.cos(a)*r,y:isl.y+Math.sin(a)*(isl.ry||30)*.8};
      }
    }
    for(const k in pos){pos[k].x=Math.min(MAP_W-10,Math.max(10,pos[k].x));pos[k].y=Math.min(MAP_H-10,Math.max(10,pos[k].y));}
    return pos;
  },[clubs,clubMembers,people]);

  // Links around the focused node: strong = direct, soft = one step further.
  const {strong,soft,lit}=useMemo(()=>{
    const strong=[],soft=[],lit=new Set();
    const key=(focus.kind==="club"?"c:":"p:")+focus.id;
    lit.add(key);
    const clubIds=focus.kind==="club"?[focus.id]:clubMembers.filter(m=>m.member_id===focus.id).map(m=>m.club_id);
    for(const cid of clubIds){
      const ck="c:"+cid; lit.add(ck);
      if(focus.kind==="person") strong.push([key,ck]);
      for(const m of clubMembers.filter(x=>x.club_id===cid&&x.member_id!==(focus.kind==="person"?focus.id:null))){
        const pk="p:"+m.member_id; if(!layout[pk]) continue;
        lit.add(pk);
        (focus.kind==="club"?strong:soft).push([ck,pk]);
      }
    }
    return {strong,soft,lit};
  },[focus,clubMembers,layout]);

  const focusClub=focus.kind==="club"?clubs.find(c=>c.id===focus.id):null;
  const focusPerson=focus.kind==="person"?people.find(p=>p.id===focus.id):null;
  const line=([a,b],cls)=>layout[a]&&layout[b]?<line key={cls+a+b} className={cls} x1={layout[a].x} y1={layout[a].y} x2={layout[b].x} y2={layout[b].y}/>:null;

  return <div className="popPage popScreen">
    <Confetti/>
    <header className="popTopBar"><button onClick={onBack} aria-label="戻る">‹</button></header>
    <div className="popStack">
      <h1 className="popName">マップ</h1>
      <p className="popNote">印を押すと、そこを中心につながりを表示します。</p>
      <div className="mapBox">
        <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} role="img" aria-label="人とクラブのつながりの地図">
          {ISLANDS.filter(i=>i.rx).map(i=><g key={i.id}>
            <ellipse className="mapIsland" cx={i.x} cy={i.y} rx={i.rx} ry={i.ry}/>
            <text className="mapIslandLabel" x={i.x} y={i.y-i.ry+14}>{i.label}</text>
          </g>)}
          {soft.map(l=>line(l,"mapLink soft"))}
          {strong.map(l=>line(l,"mapLink strong"))}
          {clubs.map(c=>{const k="c:"+c.id,p=layout[k],on=lit.has(k);return p&&<g key={k} className={"mapNode club"+(on?"":" dim")+(focus.kind==="club"&&focus.id===c.id?" focus":"")} onClick={()=>setFocus({kind:"club",id:c.id})} role="button" tabIndex={0} aria-label={`クラブ ${c.name}`} onKeyDown={e=>{if(e.key==="Enter")setFocus({kind:"club",id:c.id});}}>
            <rect x={p.x-9} y={p.y-9} width="18" height="18" rx="5"/>
            {on&&<text x={p.x} y={p.y+21}>{c.name.length>9?c.name.slice(0,9)+"…":c.name}</text>}
          </g>;})}
          {people.map(pr=>{const k="p:"+pr.id,p=layout[k],on=lit.has(k),isMe=pr.id===userId;return p&&<g key={k} className={"mapNode person"+(on?"":" dim")+(isMe?" me":"")+(focus.kind==="person"&&focus.id===pr.id?" focus":"")} onClick={()=>setFocus({kind:"person",id:pr.id})} role="button" tabIndex={0} aria-label={isMe?"あなた":pr.name} onKeyDown={e=>{if(e.key==="Enter")setFocus({kind:"person",id:pr.id});}}>
            <circle cx={p.x} cy={p.y} r={isMe?11:7} style={{fill:isMe?"#ff4f9a":AVATAR_COLORS[hashOf(pr.id||"")%AVATAR_COLORS.length]}}/>
            {(on||isMe)&&<text x={p.x} y={p.y-(isMe?15:11)}>{isMe?"あなた":pr.name}</text>}
          </g>;})}
        </svg>
      </div>
      <div className="mapLegend"><span><i className="sq"/>クラブ</span><span><i/>人</span><span><i className="me"/>あなた</span></div>

      <section className="popCard mapCard">
        {focusClub&&<><h2>クラブ</h2><b>{focusClub.name}</b><small>{focusClub.district||"地区未設定"} · {clubMembers.filter(m=>m.club_id===focusClub.id).length}人</small></>}
        {focusPerson&&<><h2>{focusPerson.id===userId?"あなた":"人"}</h2><b>{focusPerson.name||"メンバー"}</b><small>所属クラブ {clubMembers.filter(m=>m.member_id===focusPerson.id).length}件</small></>}
        <div className="popRowBtns">
          {focusClub&&<button className="popSmallBtn" onClick={()=>openDetail({kind:"club",item:focusClub})}>ページを見る</button>}
          {focusPerson&&focusPerson.id!==userId&&<button className="popSmallBtn" onClick={()=>openDetail({kind:"person",item:focusPerson})}>ページを見る</button>}
          {!(focus.kind==="person"&&focus.id===userId)&&<button className="popSmallBtn ghost" onClick={()=>setFocus({kind:"person",id:userId})}>自分に戻る</button>}
        </div>
      </section>
    </div>
  </div>;
}

// ---------------------------------------------------------------------------
// Community
// ---------------------------------------------------------------------------

function Community({ctx}){
  const {clubs,openDetail}=ctx;
  const [q,setQ]=useState("");
  const [district,setDistrict]=useState("all");
  const [fee,setFee]=useState("all");
  const [minorsOnly,setMinorsOnly]=useState(false);

  const words=q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matched=clubs.filter(c=>{
    if(district!=="all"&&c.district!==district) return false;
    if(fee==="free"&&c.is_paid) return false;
    if(fee==="paid"&&!c.is_paid) return false;
    if(minorsOnly&&!c.minors_ok) return false;
    const text=[c.name,c.activity,c.description,c.venue,c.frequency].join(" ").toLowerCase();
    return words.every(w=>text.includes(w));
  });
  const filtered=q||district!=="all"||fee!=="all"||minorsOnly;

  return <div className="popPage popScreen">
    <Confetti/>
    <div className="popStack">
      <h1 className="popName">クラブ</h1>
      <button className="popBtn" onClick={()=>openDetail({kind:"clubForm",item:null})}>＋ クラブをつくる</button>
      <input className="popSearch" value={q} onChange={e=>setQ(e.target.value)} placeholder="名前・活動内容・場所で探す" aria-label="クラブを検索"/>
      <div className="popFilters">
        <PopChoice label="地区" value={district} onChange={setDistrict} options={[["all","すべて"],...DISTRICTS.map(d=>[d,d==="市外・西海に関わる"?"市外":d])]}/>
        <PopChoice label="料金" value={fee} onChange={setFee} options={[["all","すべて"],["free","無料"],["paid","有料"]]}/>
        <div className="popChoice" role="group" aria-label="未成年">
          <button aria-pressed={minorsOnly} className={minorsOnly?"on":""} onClick={()=>setMinorsOnly(v=>!v)}>未成年OKだけ</button>
        </div>
      </div>
      {filtered&&<p className="popCount">{matched.length}件 <button onClick={()=>{setQ("");setDistrict("all");setFee("all");setMinorsOnly(false);}}>条件をクリア</button></p>}
      {!clubs.length?<p className="popEmpty">まだ登録がありません。</p>:
       !matched.length?<p className="popEmpty">条件に合うクラブは見つかりませんでした。</p>:
       <div className="popList">{matched.map(c=><ClubCard key={c.id} club={c} ctx={ctx}/>)}</div>}
    </div>
  </div>;
}

function PopChoice({label,value,onChange,options}){
  return <div className="popChoice" role="radiogroup" aria-label={label}>
    {options.map(([id,text])=><button key={id} role="radio" aria-checked={value===id} className={value===id?"on":""} onClick={()=>onChange(id)}>{text}</button>)}
  </div>;
}

// ---------------------------------------------------------------------------
// My page
// ---------------------------------------------------------------------------

function Me({loginId,ctx,tagOptions,logout,afterWithdraw,openAdmin,profile,saveProfile,message}){
  const [editing,setEditing]=useState(false);
  const [withdrawing,setWithdrawing]=useState(false);
  const [loginSetup,setLoginSetup]=useState(false);
  const [loginNotice,setLoginNotice]=useState("");
  const person=toPerson(profile||{});

  if(loginSetup==="password"||loginSetup==="answer") return <LoginChange kind={loginSetup} loginId={loginId} onBack={()=>setLoginSetup(false)} onDone={msg=>{setLoginSetup(false);setLoginNotice(msg);}}/>;

  if(withdrawing) return <Withdraw ctx={ctx} onBack={()=>setWithdrawing(false)} onDone={afterWithdraw}/>;

  if(editing) return <div className="popPage popScreen">
    <Confetti/>
    <header className="popTopBar"><button onClick={()=>setEditing(false)} aria-label="戻る">‹</button></header>
    <div className="popStack">
      <h1 className="popName">プロフィールを編集</h1>
      <ProfileForm initial={profile} minor={!!profile?.is_minor} tagOptions={tagOptions} saveProfile={saveProfile} submitLabel="保存する" onSaved={()=>setEditing(false)}/>
      {message&&<p className="popWarn" role="alert">{message}</p>}
    </div>
  </div>;

  return <PersonPage person={person} ctx={ctx} top={<>
    <div className="popMeBar">
      <button className="popSmallBtn" onClick={()=>setEditing(true)}>プロフィールを編集</button>
      {profile?.role==="admin"&&<button className="popSmallBtn ghost" onClick={openAdmin}>運営メニュー</button>}
    </div>
    {message&&<p className="popWarn" role="alert">{message}</p>}
  </>} bottom={<>
    <LoginCard loginId={loginId} notice={loginNotice} onOpen={mode=>{setLoginNotice("");setLoginSetup(mode);}}/>
    <MeFooter logout={logout} withdraw={()=>setWithdrawing(true)}/>
  </>}/>;
}

// ---------------------------------------------------------------------------
// ログインIDとパスワード (SPEC v0.4 3-1). Required right after the invite code; minors the same as adults. No email is collected:
// the account gets a hidden address <id>@LOGIN_DOMAIN that only the sign-in uses.
// ---------------------------------------------------------------------------
const LOGIN_DOMAIN="login.saikai-awaits.invalid";
const loginEmail=id=>`${id.trim().toLowerCase()}@${LOGIN_DOMAIN}`;
// The login ID of a signed-in user, or null when none is registered yet.
const loginIdOf=user=>{const e=user?.email||"";return e.endsWith("@"+LOGIN_DOMAIN)?e.slice(0,-LOGIN_DOMAIN.length-1):null;};
// Years for the secret question (newest first).
function answerYears(){const y=new Date().getFullYear();return Array.from({length:y-1925},(_,k)=>y-k);}

// Error code from the account-login function (it answers non-2xx with {error}).
async function accountLogin(body){
  const {data,error}=await supabase.functions.invoke("account-login",{body});
  if(!error) return {data};
  let code="failed";
  try{code=(await error.context.json()).error||code;}catch{}
  return {error:code};
}

function LoginCard({loginId,notice,onOpen}){
  if(!loginId) return null;
  return <section className="popCard">
    <h2>ログインID</h2>
    {notice&&<p className="popWarn" role="status">{notice}</p>}
    <p className="popNote">登録済み：ID <b>{loginId}</b>（ほかのブラウザや端末からも、このIDとパスワードで入れます）</p>
    <div className="popMeBar">
      <button className="popSmallBtn ghost" onClick={()=>onOpen("password")}>パスワードを変える</button>
      <button className="popSmallBtn ghost" onClick={()=>onOpen("answer")}>秘密の質問の答えを変える</button>
    </div>
  </section>;
}

// Change the password or the secret answer (SPEC 3-1). The current password is asked first.
function LoginChange({kind,loginId,onBack,onDone}){
  const [form,setForm]=useState({cur:"",pw:"",pw2:"",year:"",month:""});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const isPw=kind==="password";

  async function submit(e){
    e.preventDefault();
    if(!form.cur){setError("今のパスワードを入れてください。");return;}
    const body={action:"change",kind,current_password:form.cur};
    if(isPw){
      if(form.pw.length<8){setError("新しいパスワードは8文字以上にしてください。");return;}
      if(form.pw!==form.pw2){setError("2つのパスワードが同じではありません。");return;}
      body.password=form.pw;
    }else{
      if(!form.year||!form.month){setError("新しい答え（年と月）を選んでください。");return;}
      body.answer=`${form.year}-${String(form.month).padStart(2,"0")}`;
    }
    setBusy(true); setError("");
    const res=await accountLogin(body);
    if(res.error){
      setBusy(false);
      setError({wrong_password:"今のパスワードが違います。",rate_limited:"しばらく待ってからお試しください。",invalid_password:"新しいパスワードは8〜72文字にしてください。"}[res.error]||"変えられませんでした。時間をおいてもう一度お試しください。");
      return;
    }
    if(isPw){
      // A new password ends every sign-in, this one included, so sign in again right away.
      const {error:signErr}=await supabase.auth.signInWithPassword({email:loginEmail(loginId),password:form.pw});
      setBusy(false);
      if(signErr){setError("パスワードは変わりましたが、続けて入れませんでした。画面を読み込み直して、新しいパスワードで入ってください。");return;}
      onDone("パスワードを変えました。ほかの端末では、新しいパスワードで入り直してください。");
    }else{
      setBusy(false);
      onDone("秘密の質問の答えを変えました。");
    }
  }

  return <div className="popPage popScreen">
    <Confetti/>
    <header className="popTopBar"><button onClick={onBack} aria-label="戻る">‹</button></header>
    <form className="popForm popStack" onSubmit={submit}>
      <h1 className="popName">{isPw?"パスワードを変える":"秘密の質問の答えを変える"}</h1>
      <section className="popCard">
        <input type="text" name="username" value={loginId||""} autoComplete="username" readOnly hidden/>
        <label className="popField">今のパスワード<input type="password" value={form.cur} onChange={e=>set("cur",e.target.value)} autoComplete="current-password" required/></label>
      </section>
      {isPw
        ? <section className="popCard">
            <label className="popField">新しいパスワード<input type="password" value={form.pw} onChange={e=>set("pw",e.target.value)} autoComplete="new-password" minLength={8} maxLength={72} required/><span className="popHint">8文字以上。ほかの人には教えないでください。変えると、ほかの端末ではログインが切れます。</span></label>
            <label className="popField">新しいパスワード（確認のため、もう一度）<input type="password" value={form.pw2} onChange={e=>set("pw2",e.target.value)} autoComplete="new-password" minLength={8} maxLength={72} required/></label>
          </section>
        : <section className="popCard">
            <h2>秘密の質問</h2>
            <p className="popNote">あなたが西海市に初めて来た年月は？（西暦〇年〇月）</p>
            <div className="loginAnswer">
              <select className="popSelect" value={form.year} onChange={e=>set("year",e.target.value)} aria-label="年" required><option value="">年</option>{answerYears().map(y=><option key={y} value={y}>{y}年</option>)}</select>
              <select className="popSelect" value={form.month} onChange={e=>set("month",e.target.value)} aria-label="月" required><option value="">月</option>{Array.from({length:12},(_,k)=><option key={k+1} value={k+1}>{k+1}月</option>)}</select>
            </div>
            <p className="popHint">西海市生まれの人は生まれた年月、住んでいない人は初めて訪れた年月を選んでください。答えは本人以外（運営も含む）見られません。</p>
          </section>}
      {error&&<p className="popWarn" role="alert">{error}</p>}
      <button className="popBtn" disabled={busy}>{busy?"変えています…":"変える"}</button>
    </form>
  </div>;
}

// Shown right after the invite code (and to anyone still without an ID); there is no way to skip it.
function LoginSetup({onDone}){
  const years=answerYears();
  const [form,setForm]=useState({id:"",pw:"",pw2:"",year:"",month:"",agree:false});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));

  async function submit(e){
    e.preventDefault();
    const id=form.id.trim().toLowerCase();
    if(!/^[a-z0-9]{4,20}$/.test(id)){setError("ログインIDは、半角の英字と数字で4〜20文字にしてください。");return;}
    if(form.pw.length<8){setError("パスワードは8文字以上にしてください。");return;}
    if(form.pw!==form.pw2){setError("2つのパスワードが同じではありません。");return;}
    if(!form.year||!form.month){setError("秘密の質問の答え（年と月）を選んでください。");return;}
    if(!form.agree){setError("利用規約とプライバシーポリシーを読んで、同意のチェックを入れてください。");return;}
    setBusy(true); setError("");
    const answer=`${form.year}-${String(form.month).padStart(2,"0")}`;
    const res=await accountLogin({action:"register",login_id:id,password:form.pw,answer});
    if(res.error){
      setBusy(false);
      setError({id_taken:"このIDはほかの人が使っています。別のIDにしてください。",already_registered:"すでに登録しています。",invalid_id:"ログインIDは、半角の英字と数字で4〜20文字にしてください。",invalid_password:"パスワードは8〜72文字にしてください。"}[res.error]||"登録できませんでした。時間をおいてもう一度お試しください。");
      return;
    }
    // Setting a password ends the current sign-in, so sign in again with the new ID right away.
    const {error:signErr}=await supabase.auth.signInWithPassword({email:loginEmail(id),password:form.pw});
    setBusy(false);
    if(signErr){setError("登録はできましたが、続けて入れませんでした。画面を読み込み直して、IDとパスワードで入ってください。");return;}
    onDone(id);
  }

  return <div className="popPage popScreen">
    <Confetti/>
    <form className="popForm popStack" onSubmit={submit}>
      <h1 className="popName">ログインIDを決めましょう</h1>
      <p className="popNote">次からは、このIDとパスワードで入ります。ほかのブラウザやスマホからも入れます。決めるまで、先へは進めません。</p>
      <section className="popCard">
        <label className="popField">ログインID<input value={form.id} onChange={e=>set("id",e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={20} required/><span className="popHint">半角の英字と数字で4〜20文字。ほかの人には見えません。</span></label>
        <label className="popField">パスワード<input type="password" value={form.pw} onChange={e=>set("pw",e.target.value)} autoComplete="new-password" minLength={8} maxLength={72} required/><span className="popHint">8文字以上。運営も見られません。ほかの人には教えないでください。</span></label>
        <label className="popField">パスワード（確認のため、もう一度）<input type="password" value={form.pw2} onChange={e=>set("pw2",e.target.value)} autoComplete="new-password" minLength={8} maxLength={72} required/></label>
      </section>
      <section className="popCard">
        <h2>秘密の質問</h2>
        <p className="popNote">あなたが西海市に初めて来た年月は？（西暦〇年〇月）</p>
        <div className="loginAnswer">
          <select className="popSelect" value={form.year} onChange={e=>set("year",e.target.value)} aria-label="年" required><option value="">年</option>{years.map(y=><option key={y} value={y}>{y}年</option>)}</select>
          <select className="popSelect" value={form.month} onChange={e=>set("month",e.target.value)} aria-label="月" required><option value="">月</option>{Array.from({length:12},(_,k)=><option key={k+1} value={k+1}>{k+1}月</option>)}</select>
        </div>
        <p className="popHint">西海市生まれの人は生まれた年月、住んでいない人は初めて訪れた年月を選んでください。パスワードを忘れたときに使います。答えは本人以外（運営も含む）見られません。</p>
      </section>
      <section className="popCard">
        <label className="loginAgree"><input type="checkbox" checked={form.agree} onChange={e=>set("agree",e.target.checked)}/>
          <span><a href="/terms" target="_blank" rel="noopener">利用規約</a>と<a href="/privacy" target="_blank" rel="noopener">プライバシーポリシー</a>を読んで、同意します</span></label>
      </section>
      {error&&<p className="popWarn" role="alert">{error}</p>}
      <button className="popBtn" disabled={busy}>{busy?"登録しています…":"登録する"}</button>
    </form>
  </div>;
}

function MeFooter({logout,withdraw}){
  return <>
    <button className="popLogout" onClick={logout}>ログアウト</button>
    <button className="popWithdrawLink" onClick={withdraw}>退会する</button>
    <LegalLinks/>
  </>;
}

// 利用規約・プライバシーポリシー (SPEC v0.5 3-1): readable without signing in.
function LegalLinks(){
  return <nav className="legalFooter"><a href="/terms">利用規約</a><a href="/privacy">プライバシーポリシー</a></nav>;
}

// 退会 (SPEC 4-6). Clubs where I am the only admin need a new admin chosen from their other
// members (minors may be chosen); clubs where I am the only member are deleted with the account.
function Withdraw({ctx,onBack,onDone}){
  const {clubs,clubMembers,others,userId}=ctx;
  const [picks,setPicks]=useState({});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const nameOf=id=>others.find(p=>p.id===id)?.name||"メンバー";

  const mine=clubs.filter(c=>clubMembers.some(m=>m.club_id===c.id&&m.member_id===userId));
  const alone=[],handover=[];
  for(const c of mine){
    const rest=clubMembers.filter(m=>m.club_id===c.id&&m.member_id!==userId);
    const iAmAdmin=clubMembers.some(m=>m.club_id===c.id&&m.member_id===userId&&m.is_admin);
    if(!rest.length) alone.push(c);
    else if(iAmAdmin&&!rest.some(m=>m.is_admin)) handover.push({club:c,candidates:rest.map(m=>m.member_id)});
  }
  const ready=handover.every(h=>picks[h.club.id]);

  async function submit(){
    if(!ready||busy) return;
    if(!window.confirm("本当に退会しますか？\nあなたのデータはすべて消え、元には戻せません。")) return;
    setBusy(true); setError("");
    const {error}=await supabase.rpc("withdraw",{p_handover:picks});
    if(error){
      setBusy(false);
      setError(error.message?.includes("handover_required")||error.message?.includes("invalid_handover")
        ?"クラブの様子が変わったようです。画面を開き直して、もう一度選んでください。"
        :"退会できませんでした。時間をおいてもう一度お試しください。");
      return;
    }
    await onDone();
  }

  return <div className="popPage popScreen">
    <Confetti/>
    <header className="popTopBar"><button onClick={onBack} aria-label="戻る">‹</button></header>
    <div className="popStack">
      <h1 className="popName">退会する</h1>
      <section className="popCard withdrawWarn">
        <h2>ご注意ください</h2>
        <p>退会すると、あなたのプロフィール、属性タグ、よくいる場所、連絡先、所属、投稿した動画がすべて消えます。元には戻せません。</p>
        <p>もう一度使うには、新しい招待コードが必要です。</p>
      </section>

      {handover.map(({club,candidates})=><section key={club.id} className="popCard">
        <h2>「{club.name}」の新しい管理者</h2>
        <p className="popNote">あなたはこのクラブのただ1人の管理者です。メンバーの中から、新しい管理者を選んでください。</p>
        <select className="popSelect" value={picks[club.id]||""} onChange={e=>setPicks(p=>({...p,[club.id]:e.target.value}))} aria-label={`${club.name}の新しい管理者`}>
          <option value="">選んでください</option>
          {candidates.map(id=><option key={id} value={id}>{nameOf(id)}</option>)}
        </select>
      </section>)}

      {alone.length>0&&<section className="popCard">
        <h2>一緒に削除されるクラブ</h2>
        <p className="popNote">ほかにメンバーがいないため、次のクラブも一緒に削除されます。</p>
        <ul className="withdrawList">{alone.map(c=><li key={c.id}>{c.name}</li>)}</ul>
      </section>}

      {!ready&&<p className="popWarn">すべてのクラブで新しい管理者を選ぶと、退会できます。</p>}
      {error&&<p className="popWarn" role="alert">{error}</p>}
      <button className="popBtn danger" disabled={!ready||busy} onClick={submit}>{busy?"退会しています…":"退会する"}</button>
    </div>
  </div>;
}


function ProfileForm({initial,minor,tagOptions=[],saveProfile,submitLabel,onSaved}){
  const [form,setForm]=useState({
    name:initial?.name||"",area:initial?.area||"",bio:initial?.bio||"",
    tags:initial?.tags||[],
    spot_districts:initial?.spot_districts||[],
    spot_places:initial?.spot_places?.length?initial.spot_places:[""],
    contacts:(initial?.contacts||[]).map(c=>({type:c.type||"line",value:c.value||""}))
  });
  const [saving,setSaving]=useState(false);
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const toggleDistrict=d=>set("spot_districts",form.spot_districts.includes(d)?form.spot_districts.filter(x=>x!==d):[...form.spot_districts,d]);
  const setPlace=(i,v)=>set("spot_places",form.spot_places.map((p,j)=>j===i?v:p));
  const setContact=(i,k,v)=>set("contacts",form.contacts.map((c,j)=>j===i?{...c,[k]:v}:c));

  async function submit(e){
    e.preventDefault(); setSaving(true);
    const ok=await saveProfile({
      ...form,
      spot_places:minor?[]:form.spot_places.map(p=>p.trim()).filter(Boolean).slice(0,MAX_PLACES),
      spot_districts:minor?[]:form.spot_districts,
      contacts:minor?[]:form.contacts.map(c=>({type:c.type,value:c.value.trim()})).filter(c=>c.value).slice(0,MAX_CONTACTS)
    });
    setSaving(false);
    if(ok) onSaved?.();
  }

  return <form className="popForm popStack" onSubmit={submit}>
    <section className="popCard">
      <label className="popField">{minor?"ニックネーム":"名前"}<input required maxLength={80} value={form.name} onChange={e=>set("name",e.target.value)}/>{minor&&<span className="popHint">本名ではなく、ニックネームを入れてください。</span>}</label>
      <label className="popField">住んでいる地区<select required value={form.area} onChange={e=>set("area",e.target.value)}><option value="">選んでください</option>{DISTRICTS.map(d=><option key={d}>{d}</option>)}</select></label>
      <label className="popField">ひとこと（自己紹介）<small>任意</small><textarea rows="3" maxLength={500} value={form.bio} onChange={e=>set("bio",e.target.value)}/></label>
    </section>

    <section className="popCard"><TagPicker value={form.tags} options={tagOptions} onChange={tags=>set("tags",tags)}/>
      <span className="popHint">「AI」「釣り」「音楽」「芸術」「地域のお店」を入れると、「つながる」のカテゴリーに表示されます。</span>
    </section>

    {!minor&&<section className="popCard">
      <h2>よくいる場所<small>任意</small></h2>
      <div className="popField">地区（いくつでも）
        <div className="popChoice wrap" role="group" aria-label="よくいる地区">
          {DISTRICTS.map(d=><button type="button" key={d} aria-pressed={form.spot_districts.includes(d)} className={form.spot_districts.includes(d)?"on":""} onClick={()=>toggleDistrict(d)}>{d}</button>)}
        </div>
      </div>
      <div className="popField">具体的な場所（3つまで）
        <p className="popWarn">ここに書いた場所は、ログインしている全員に見えます。</p>
        {form.spot_places.map((p,i)=><input key={i} maxLength={60} value={p} onChange={e=>setPlace(i,e.target.value)} placeholder="例：大島港の東の釣りポイント" aria-label={`具体的な場所${i+1}`}/>)}
        {form.spot_places.length<MAX_PLACES&&<button type="button" className="popSmallBtn ghost" onClick={()=>set("spot_places",[...form.spot_places,""])}>＋ 場所を追加</button>}
      </div>
    </section>}

    {!minor&&<section className="popCard">
      <h2>連絡先<small>任意・5件まで</small></h2>
      <span className="popHint">入れた連絡先は、ログインしている全員に見えます。</span>
      {form.contacts.map((c,i)=><div className="popContact" key={i}>
        <select aria-label={`連絡先${i+1}の種類`} value={c.type} onChange={e=>setContact(i,"type",e.target.value)}>{CONTACT_TYPES.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select>
        <input aria-label={`連絡先${i+1}`} maxLength={200} value={c.value} onChange={e=>setContact(i,"value",e.target.value)} placeholder={CONTACT_PLACEHOLDERS[c.type]}/>
        <button type="button" className="popSmallBtn ghost" onClick={()=>set("contacts",form.contacts.filter((_,j)=>j!==i))}>この連絡先を消す</button>
      </div>)}
      {form.contacts.length<MAX_CONTACTS&&<button type="button" className="popSmallBtn" onClick={()=>set("contacts",[...form.contacts,{type:"line",value:""}])}>＋ 連絡先を追加</button>}
    </section>}

    <button className="popBtn" disabled={saving}>{saving?"保存中…":submitLabel}</button>
  </form>;
}

function TagPicker({value,options,onChange}){
  const [q,setQ]=useState("");
  const [draft,setDraft]=useState("");
  const selected=new Set(value);
  const full=value.length>=MAX_TAGS;
  const all=[...value.filter(t=>!options.includes(t)),...options];
  const shown=all.filter(t=>!q.trim()||t.toLowerCase().includes(q.trim().toLowerCase()));

  function toggle(t){
    if(selected.has(t)) onChange(value.filter(x=>x!==t));
    else if(!full) onChange([...value,t]);
  }
  function add(){
    const t=draft.trim().slice(0,40);
    if(!t) return;
    if(!selected.has(t)&&!full) onChange([...value,t]);
    setDraft(""); setQ("");
  }

  return <div className="tagPicker">
    <div className="tagPickerHead"><b>属性タグ</b><small>{value.length}／{MAX_TAGS}</small></div>
    <input value={q} onChange={e=>setQ(e.target.value)} placeholder="タグを探す" aria-label="タグを探す"/>
    <div className="tagChoices" role="group" aria-label="属性タグを選ぶ">
      {shown.map(t=><button type="button" key={t} aria-pressed={selected.has(t)} className={selected.has(t)?"on":""} disabled={!selected.has(t)&&full} onClick={()=>toggle(t)}>{t}</button>)}
      {!shown.length&&<span className="formHint">見つかりません。下から新しいタグとして追加できます。</span>}
    </div>
    <div className="tagAdd">
      <input value={draft} maxLength={40} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();add();}}} placeholder="＋ 新しいタグ（例：元野球部）" aria-label="新しいタグ"/>
      <button type="button" onClick={add} disabled={!draft.trim()||full}>追加</button>
    </div>
    <span className="formHint">追加したタグは、保存すると他の人も選べるようになります。</span>
  </div>;
}

// ---------------------------------------------------------------------------
// Detail screens
// ---------------------------------------------------------------------------

// Pop cover pattern for clubs without a photo; the pattern is picked from the club id so it stays the same.
const COVER_PATTERNS=[
  {bg:"linear-gradient(160deg,#5ec8f2 0%,#1c8fd0 58%,#0d5f9e 100%)",a:"#ffcf2e",b:"#ffffff",c:"#ff4f9a",d:"#0d2b4e"},
  {bg:"linear-gradient(160deg,#ff9ec8 0%,#ff4f9a 100%)",a:"#ffcf2e",b:"#ffffff",c:"#0d2b4e",d:"#1fb57a"},
  {bg:"linear-gradient(160deg,#ffe27a 0%,#ffcf2e 100%)",a:"#ff4f9a",b:"#ffffff",c:"#1fb57a",d:"#0d2b4e"},
  {bg:"linear-gradient(160deg,#7fe0b4 0%,#1fb57a 100%)",a:"#ffcf2e",b:"#ffffff",c:"#ff4f9a",d:"#0d2b4e"}
];
const AVATAR_COLORS=["#ffcf2e","#ff9ec8","#9fe3c6","#a9d8ff","#ffd99a","#d6c4ff"];

function hashOf(v=""){let h=0;for(const ch of v)h=(h*31+ch.charCodeAt(0))>>>0;return h;}

function ClubCover({club,className}){
  if(club?.imageSrc) return <div className={className+" clubCover"} role="img" aria-label={`${club.name}のトップイメージ`} style={{backgroundImage:`url("${club.imageSrc}")`}}></div>;
  const p=COVER_PATTERNS[hashOf(club?.id)%COVER_PATTERNS.length];
  return <div className={className+" clubCover"} aria-hidden="true" style={{background:p.bg}}>
    <svg viewBox="0 0 300 150" preserveAspectRatio="xMidYMid slice">
      <circle cx="232" cy="44" r="22" fill={p.a}/>
      <path d="M0 102 q25 -14 50 0 t50 0 t50 0 t50 0 t50 0 t50 0 v48 h-300z" fill={p.b} opacity=".9"/>
      <path d="M0 120 q25 -12 50 0 t50 0 t50 0 t50 0 t50 0 t50 0 v30 h-300z" fill={p.c} opacity=".85"/>
      <path d="M70 92 l18 -34 l18 34 z" fill={p.d}/>
      <rect x="140" y="30" width="26" height="8" rx="4" fill={p.d} transform="rotate(-20 153 34)"/>
    </svg>
  </div>;
}

// Only web links and phone numbers become clickable; anything else is shown as text.
function contactHref(url=""){
  const u=url.trim();
  if(/^https?:\/\//i.test(u)) return u;
  if(/^tel:[0-9+\-() ]+$/i.test(u)) return u;
  return "";
}

function DetailView({detail,onBack,ctx}){
  const {kind,item}=detail;

  if(kind==="person") return <PersonPage person={item} ctx={ctx} onBack={onBack}/>;
  if(kind==="nearby") return <Nearby ctx={ctx} onBack={onBack}/>;
  if(kind==="map") return <MindMap ctx={ctx} onBack={onBack}/>;

  if(kind==="clubForm") return <ClubForm club={item} onBack={item?()=>ctx.openDetail({kind:"club",item}):onBack} ctx={ctx}/>;
  return <ClubPage club={ctx.clubs.find(c=>c.id===item.id)||item} onBack={onBack} ctx={ctx}/>;
}

function ClubPage({club,onBack,ctx}){
  const {clubMembers,membersOf,isMemberOf,canEditClub,joinClub,leaveClub,userId,profile,openDetail}=ctx;
  const [notice,setNotice]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const contactRef=useRef(null);
  const adultsOnlyForMe=!!profile?.is_minor&&!club.minors_ok;
  const lastAdmin=clubMembers.filter(m=>m.club_id===club.id&&m.is_admin).every(m=>m.member_id===userId)
    &&clubMembers.some(m=>m.club_id===club.id&&m.is_admin&&m.member_id===userId);

  function wantToJoin(){
    setNotice(true);
    contactRef.current?.scrollIntoView({behavior:"smooth",block:"start"});
  }

  async function join(){
    if(!window.confirm("所属すると、このクラブのメンバー欄とあなたのプロフィールに表示されます（隠せません）。所属しますか？")) return;
    setBusy(true); setError(await joinClub(club.id)); setBusy(false);
  }

  async function leave(){
    const msg=lastAdmin
      ? "あなたがやめると、このクラブの管理者がいなくなります。運営が代わりに管理します。このクラブに投稿したあなたの動画も消えます。所属をやめますか？"
      : "このクラブの所属をやめますか？このクラブに投稿したあなたの動画も消えます。";
    if(!window.confirm(msg)) return;
    setBusy(true); setError(await leaveClub(club.id)); setBusy(false);
  }
  const members=membersOf(club.id);
  const joined=isMemberOf(club.id);
  const contacts=(Array.isArray(club.contacts)?club.contacts:[]).filter(c=>c&&(c.label||c.url||c.note));
  const about=[["活動内容",club.activity],["活動場所",club.venue],["頻度",club.frequency]].filter(([,v])=>v);

  return <div className="popPage">
    <Confetti/>
    <header className="popTopBar"><button onClick={onBack} aria-label="戻る">‹</button>
      {canEditClub(club.id)&&<button className="popEditBtn" onClick={()=>openDetail({kind:"clubForm",item:club})}>編集する</button>}
    </header>
    <div className="popStack">
      <ClubCover club={club} className="popCover"/>
      <h1 className="popName">{club.name}</h1>
      <div className="popStats">
        <div><small>メンバー</small><b>{members.length}人</b></div>
        <div><small>エリア</small><b>{club.district||"未設定"}</b></div>
        <div className="you"><small>あなた</small><b>{joined?"所属中":"未所属"}</b></div>
      </div>
      {about.length>0&&<section className="popCard">
        <h2>コミュニティについて</h2>
        <dl className="popRows">{about.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </section>}
      {club.description&&<section className="popCard"><h2>説明</h2><p>{club.description}</p></section>}
      <section className="popCard">
        <h2>参加条件</h2>
        <div className="popChips">
          <span className={club.is_paid?"hot":"ok"}>{club.is_paid?"有料":"無料"}</span>
          <span className={club.minors_ok?"ok":""}>{club.minors_ok?"未成年OK":"大人のみ"}</span>
        </div>
      </section>
      {joined&&<ClubVideosCard club={club} ctx={ctx}/>}
      {!joined&&<button className="popBtn" onClick={wantToJoin}>参加したい</button>}

      <h2 className="popSecHead popAnchor" ref={contactRef}>連絡・参加の方法</h2>
      {notice&&<p className="popCheer" role="status">まずは連絡してみましょう！</p>}
      {contacts.length?contacts.map((c,i)=>{
        const href=contactHref(c.url);
        const body=<>{c.label||c.url}{c.note&&<small>{c.note}</small>}</>;
        return href
          ? <a key={i} className="popLink" href={href} target="_blank" rel="noopener noreferrer">{body}</a>
          : <div key={i} className="popLink static">{body}</div>;
      }):<div className="popLink static">準備中<small>連絡方法はまだ登録されていません</small></div>}

      <div className="popJoinRow">
        {joined
          ? <button className="popSmallBtn ghost" disabled={busy} onClick={leave}>所属をやめる</button>
          : adultsOnlyForMe
            ? <span className="popHint">このクラブは大人のみです。</span>
            : <button className="popSmallBtn" disabled={busy} onClick={join}>このクラブに所属する</button>}
      </div>
      {error&&<p className="popWarn" role="alert">{error}</p>}
      <h2 className="popSecHead">参加メンバー（{members.length}人）</h2>
      {members.length
        ? <div className="popMembers" aria-label="参加メンバー（横にスワイプ）" tabIndex={0}>
            {members.map(m=><button key={m.member_id} className="popMember" onClick={()=>openDetail({kind:"person",item:m.person})}>
              {m.person.avatar
                ? <img src={m.person.avatar} alt=""/>
                : <i style={{background:AVATAR_COLORS[hashOf(m.member_id)%AVATAR_COLORS.length]}} aria-hidden="true">{(m.person.name||"?").slice(0,1)}</i>}
              <span>{m.person.name}</span>
              {m.is_admin&&<span className="adminBadge">管理者</span>}
              {m.person.minor&&<MinorBadge/>}
            </button>)}
          </div>
        : <p className="popEmpty">まだメンバーはいません。</p>}
      <p className="popUpdated">最終更新 {formatDay(club.updated_at)}</p>
    </div>
  </div>;
}

// Shown only to members of the club (the caller checks); the database also refuses others.
function ClubVideosCard({club,ctx}){
  const [reload,setReload]=useState(0);
  const videos=useClubVideos([club.id],reload);
  const [open,setOpen]=useState(false);
  if(!videos) return null;
  return <section className="popCard">
    <h2>このクラブの動画<small>{videos.length}本・24時間で消えます</small></h2>
    {videos.length
      ? <button className="popSmallBtn" onClick={()=>setOpen(true)}>見る</button>
      : <p className="popEmpty">24時間以内の動画はありません。</p>}
    {open&&<VideoPlayer club={club} videos={videos} ctx={ctx} onClose={()=>setOpen(false)} onDeleted={()=>setReload(x=>x+1)}/>}
  </section>;
}

const DISTRICTS=["西彼町","西海町","大島町","崎戸町","大瀬戸町","市外・西海に関わる"];
const CLUB_ERRORS={
  invalid_name:"名前を入れてください（80文字まで）。",
  invalid_activity:"活動内容を入れてください（300文字まで）。",
  invalid_district:"地区を選んでください。",
  invalid_contacts:"連絡・参加の方法を1つ以上入れてください（10件まで）。",
  too_long:"文字数が多すぎる項目があります。",
  invalid_image:"写真をもう一度選び直してください。",
  has_minor_members:"未成年のメンバーがいるため、「未成年参加可」を「いいえ」にはできません。",
  forbidden:"このクラブを編集する権限がありません。"
};
const IMAGE_TYPES={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"};
const MAX_IMAGE_BYTES=5*1024*1024;

function ClubForm({club,onBack,ctx}){
  const {userId,profile,reloadClubs,openDetail}=ctx;
  const minor=!!profile?.is_minor;
  const editing=!!club;
  const [form,setForm]=useState({
    name:club?.name||"",activity:club?.activity||"",description:club?.description||"",
    district:club?.district||"",venue:club?.venue||"",frequency:club?.frequency||"",
    is_paid:club?Boolean(club.is_paid):null,
    minors_ok:minor?true:club?Boolean(club.minors_ok):null,
    image_url:club?.image_url||""
  });
  const [contacts,setContacts]=useState(()=>{
    const list=(Array.isArray(club?.contacts)?club.contacts:[]).map(c=>({label:c.label||"",url:c.url||"",note:c.note||""}));
    return list.length?list:[{label:"",url:"",note:""}];
  });
  const [preview,setPreview]=useState(club?.imageSrc||"");
  const [uploading,setUploading]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");

  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const setContact=(i,k,v)=>setContacts(list=>list.map((c,j)=>j===i?{...c,[k]:v}:c));

  async function pickImage(e){
    const file=e.target.files?.[0];
    e.target.value="";
    if(!file) return;
    const ext=IMAGE_TYPES[file.type];
    if(!ext){setError("写真は JPEG・PNG・WebP のどれかにしてください。");return;}
    if(file.size>MAX_IMAGE_BYTES){setError("写真は5MBまでです。");return;}
    setUploading(true); setError("");
    const path=`${userId}/${crypto.randomUUID()}.${ext}`;
    const {error:upErr}=await supabase.storage.from(CLUB_IMAGE_BUCKET).upload(path,file,{contentType:file.type});
    setUploading(false);
    if(upErr){setError("写真をアップロードできませんでした。");return;}
    set("image_url",path);
    setPreview(URL.createObjectURL(file));
  }

  async function submit(e){
    e.preventDefault();
    if(form.is_paid===null){setError("有料かどうかを選んでください。");return;}
    if(form.minors_ok===null){setError("未成年が参加できるかを選んでください。");return;}
    setSaving(true); setError("");
    const payload={...form,contacts:contacts.filter(c=>c.label.trim()||c.url.trim()||c.note.trim())};
    const {data,error:rpcErr}=editing
      ? await supabase.rpc("update_club",{p_id:club.id,p:payload})
      : await supabase.rpc("create_club",{p:payload});
    if(rpcErr){
      setSaving(false);
      const code=Object.keys(CLUB_ERRORS).find(k=>rpcErr.message?.includes(k));
      setError(code?CLUB_ERRORS[code]:"保存できませんでした。時間をおいてもう一度お試しください。");
      return;
    }
    const fresh=await reloadClubs();
    setSaving(false);
    openDetail({kind:"club",item:fresh?.find(c=>c.id===data.id)||data});
  }

  const YesNo=({value,onChange,yes,no,disabled})=><div className="popToggle" role="radiogroup">
    <button type="button" role="radio" aria-checked={value===true} className={value===true?"on":""} disabled={disabled} onClick={()=>onChange(true)}>{yes}</button>
    <button type="button" role="radio" aria-checked={value===false} className={value===false?"on":""} disabled={disabled} onClick={()=>onChange(false)}>{no}</button>
  </div>;

  return <div className="popPage">
    <Confetti/>
    <header className="popTopBar"><button onClick={onBack} aria-label="戻る">‹</button></header>
    <form className="popStack popForm" onSubmit={submit}>
      <h1 className="popName">{editing?"クラブを編集":"クラブをつくる"}</h1>
      <p className="popNote">登録内容は運営が確認します。不適切な内容は削除される場合があります。</p>

      <section className="popCard">
        <h2>トップ写真<small>任意</small></h2>
        {preview
          ? <div className="popCover clubCover" style={{backgroundImage:`url("${preview}")`}} role="img" aria-label="選んだ写真"></div>
          : <ClubCover club={{id:club?.id||"new",name:form.name}} className="popCover"/>}
        <div className="popRowBtns">
          <label className="popSmallBtn">{uploading?"アップロード中…":preview?"写真を変える":"写真を選ぶ"}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={pickImage} disabled={uploading} hidden/></label>
          {preview&&<button type="button" className="popSmallBtn ghost" onClick={()=>{set("image_url","");setPreview("");}}>写真を外す</button>}
        </div>
        <span className="popHint">JPEG・PNG・WebP、5MBまで。写真がないときは絵柄が出ます。</span>
      </section>

      <section className="popCard">
        <label className="popField">名前<input required maxLength={80} value={form.name} onChange={e=>set("name",e.target.value)} placeholder="西海フィッシングCLUB"/></label>
        <label className="popField">活動内容<textarea required rows="2" maxLength={300} value={form.activity} onChange={e=>set("activity",e.target.value)} placeholder="海釣り・さばき方教室"/></label>
        <label className="popField">地区<select required value={form.district} onChange={e=>set("district",e.target.value)}><option value="">選んでください</option>{DISTRICTS.map(d=><option key={d}>{d}</option>)}</select></label>
        <label className="popField">活動場所<small>任意</small><input maxLength={120} value={form.venue} onChange={e=>set("venue",e.target.value)} placeholder="大島港 東岸壁"/></label>
        <label className="popField">頻度<small>任意</small><input maxLength={80} value={form.frequency} onChange={e=>set("frequency",e.target.value)} placeholder="毎週土曜の朝"/></label>
        <label className="popField">説明<small>任意</small><textarea rows="4" maxLength={1000} value={form.description} onChange={e=>set("description",e.target.value)}/></label>
      </section>

      <section className="popCard">
        <h2>参加条件</h2>
        <div className="popField">有料かどうか<YesNo value={form.is_paid} onChange={v=>set("is_paid",v)} yes="有料" no="無料"/></div>
        <div className="popField">未成年の参加<YesNo value={form.minors_ok} onChange={v=>set("minors_ok",v)} yes="参加できる" no="大人のみ" disabled={minor}/>
          {minor&&<span className="popHint">未成年の人が管理するクラブは「参加できる」になります。</span>}</div>
      </section>

      <section className="popCard">
        <h2>連絡・参加の方法</h2>
        {minor
          ? <p className="popWarn">個人のLINEや電話番号は入れず、クラブ用のアカウントを入れてください。</p>
          : <span className="popHint">クラブ用のLINE・Instagram などを入れてください。リンクがなくても「直接来てOK」などの文だけでも大丈夫です。</span>}
        {contacts.map((c,i)=><div className="popContact" key={i}>
          <input aria-label={`連絡方法${i+1}の名前`} maxLength={60} value={c.label} onChange={e=>setContact(i,"label",e.target.value)} placeholder="名前（例：LINEオープンチャット）"/>
          <input aria-label={`連絡方法${i+1}のリンクまたは電話番号`} maxLength={300} value={c.url} onChange={e=>setContact(i,"url",e.target.value)} placeholder="https://… または tel:0959…"/>
          <input aria-label={`連絡方法${i+1}のひとこと`} maxLength={120} value={c.note} onChange={e=>setContact(i,"note",e.target.value)} placeholder="ひとこと（例：土曜6時 大島港）"/>
          {contacts.length>1&&<button type="button" className="popSmallBtn ghost" onClick={()=>setContacts(list=>list.filter((_,j)=>j!==i))}>この連絡方法を消す</button>}
        </div>)}
        {contacts.length<10&&<button type="button" className="popSmallBtn" onClick={()=>setContacts(list=>[...list,{label:"",url:"",note:""}])}>＋ 追加</button>}
      </section>

      {error&&<p className="popWarn" role="alert">{error}</p>}
      <button className="popBtn" disabled={saving||uploading}>{saving?"保存中…":editing?"保存する":"公開する"}</button>
    </form>
  </div>;
}

