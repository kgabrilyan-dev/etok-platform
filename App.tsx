import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  Heart, MessageCircle, Plus, Search, Home, UserRound, LogOut,
  Video, Image as ImageIcon, ShieldCheck, X, Loader2, Send, Flag,
  Users, CheckCircle2, Clock3
} from "lucide-react";
import { isConfigured, supabase } from "./supabase";

type Profile = { id: string; username: string; display_name: string | null; avatar_url: string | null; bio: string | null; role?: string };
type Post = { id: string; user_id: string; caption: string; media_url: string; media_type: "video" | "image"; created_at: string; status?: "pending" | "published" | "rejected" | "hidden"; profiles?: Profile; likes?: { user_id: string }[]; comments?: { id: string; body: string; user_id: string; profiles?: Profile }[] };
type Story = { id: string; user_id: string; media_url: string | null; text: string | null; created_at: string; expires_at: string; profiles?: Profile };
type Tab = "feed" | "search" | "profile" | "admin";

const initials = (s?: string | null) => (s || "Е").slice(0, 1).toUpperCase();
const niceDate = (s: string) => new Date(s).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [tab, setTab] = useState<Tab>("feed");
  const [posts, setPosts] = useState<Post[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authUsername, setAuthUsername] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [showComposer, setShowComposer] = useState(false);
  const [showStoryComposer, setShowStoryComposer] = useState(false);
  const [caption, setCaption] = useState("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [storyText, setStoryText] = useState("");
  const [storyFile, setStoryFile] = useState<File | null>(null);
  const [searchText, setSearchText] = useState("");
  const [searchUsers, setSearchUsers] = useState<Profile[]>([]);
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  const [commentText, setCommentText] = useState("");
  const [myPosts, setMyPosts] = useState<Post[]>([]);
  const [following, setFollowing] = useState<string[]>([]);
  const [adminPosts, setAdminPosts] = useState<Post[]>([]);

  useEffect(() => {
    if (!supabase) { setLoading(false); return; }
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!supabase || !session?.user) { setProfile(null); setLoading(false); return; }
    void loadAccount();
  }, [session?.user.id]);

  useEffect(() => {
    if (supabase) void loadFeed();
  }, [session?.user.id]);

  async function loadAccount() {
    if (!supabase || !session) return;
    const { data } = await supabase.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
    if (data) setProfile(data as Profile);
    const { data: follows } = await supabase.from("follows").select("following_id").eq("follower_id", session.user.id);
    setFollowing((follows || []).map(x => x.following_id));
  }

  async function loadFeed() {
    if (!supabase) return;
    setLoading(true);
    const { data, error } = await supabase.from("posts")
      .select("id,user_id,caption,media_url,media_type,created_at,profiles(id,username,display_name,avatar_url,bio),likes(user_id),comments(id,body,user_id,profiles(username))")
      .eq("status", "published").order("created_at", { ascending: false }).limit(50);
    if (error) setNotice(error.message);
    else setPosts((data || []) as unknown as Post[]);
    if (session?.user) {
      const { data: own } = await supabase.from("posts").select("*").eq("user_id", session.user.id).order("created_at", { ascending: false });
      setMyPosts((own || []) as Post[]);
      const { data: activeStories } = await supabase.from("stories")
        .select("*,profiles(id,username,display_name,avatar_url,bio)")
        .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false });
      setStories((activeStories || []) as Story[]);
    }
    setLoading(false);
  }

  async function authenticate(e: FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true); setNotice("");
    if (authMode === "signup") {
      const username = authUsername.trim().toLowerCase();
      if (!/^[a-z0-9_]{3,20}$/.test(username)) {
        setNotice("Имя пользователя: 3–20 символов, латинские буквы, цифры и _.");
        setBusy(false); return;
      }
      const { error } = await supabase.auth.signUp({
        email: authEmail, password: authPassword,
        options: { data: { username, display_name: authUsername.trim() } }
      });
      if (error) setNotice(error.message);
      else setNotice("Проверьте почту для подтверждения регистрации. После подтверждения войдите в аккаунт.");
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password: authPassword });
      if (error) setNotice(error.message);
    }
    setBusy(false);
  }

  async function signOut() {
    if (!supabase) return;
    await supabase.auth.signOut(); setProfile(null); setPosts([]); setStories([]);
  }

  async function uploadPost(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !session || !uploadFile) return;
    if (!uploadFile.type.startsWith("video/") && !uploadFile.type.startsWith("image/")) { setNotice("Можно загрузить только видео или изображение."); return; }
    if (uploadFile.size > 150 * 1024 * 1024) { setNotice("Максимальный размер файла — 150 МБ."); return; }
    setBusy(true); setNotice("");
    const ext = uploadFile.name.split(".").pop()?.toLowerCase() || "mp4";
    const path = `${session.user.id}/${crypto.randomUUID()}.${ext}`;
    const { error: storageError } = await supabase.storage.from("etok-media").upload(path, uploadFile, { contentType: uploadFile.type, upsert: false });
    if (storageError) { setNotice(storageError.message); setBusy(false); return; }
    const { data: urlData } = supabase.storage.from("etok-media").getPublicUrl(path);
    const { error } = await supabase.from("posts").insert({
      user_id: session.user.id, caption: caption.trim(), media_url: urlData.publicUrl,
      media_path: path, media_type: uploadFile.type.startsWith("video/") ? "video" : "image", status: "pending"
    });
    if (error) setNotice(error.message);
    else { setNotice("Публикация отправлена на проверку модератору."); setShowComposer(false); setCaption(""); setUploadFile(null); await loadFeed(); }
    setBusy(false);
  }

  async function publishStory(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !session) return;
    if (!storyText.trim() && !storyFile) { setNotice("Добавьте текст или фотографию."); return; }
    setBusy(true);
    let mediaUrl: string | null = null, mediaPath: string | null = null;
    if (storyFile) {
      if (!storyFile.type.startsWith("image/")) { setNotice("Для истории выберите изображение."); setBusy(false); return; }
      const ext = storyFile.name.split(".").pop() || "jpg";
      mediaPath = `${session.user.id}/stories/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from("etok-media").upload(mediaPath, storyFile, { contentType: storyFile.type });
      if (error) { setNotice(error.message); setBusy(false); return; }
      mediaUrl = supabase.storage.from("etok-media").getPublicUrl(mediaPath).data.publicUrl;
    }
    const { error } = await supabase.from("stories").insert({ user_id: session.user.id, text: storyText.trim(), media_url: mediaUrl, media_path: mediaPath });
    if (error) setNotice(error.message);
    else { setShowStoryComposer(false); setStoryText(""); setStoryFile(null); await loadFeed(); setNotice("История опубликована."); }
    setBusy(false);
  }

  async function toggleLike(post: Post) {
    if (!supabase || !session) return;
    const exists = (post.likes || []).some(x => x.user_id === session.user.id);
    if (exists) await supabase.from("likes").delete().eq("post_id", post.id).eq("user_id", session.user.id);
    else await supabase.from("likes").insert({ post_id: post.id, user_id: session.user.id });
    await loadFeed();
  }

  async function addComment(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !session || !selectedPost || !commentText.trim()) return;
    const { error } = await supabase.from("comments").insert({ post_id: selectedPost.id, user_id: session.user.id, body: commentText.trim() });
    if (error) setNotice(error.message);
    else { setCommentText(""); await loadFeed(); const fresh = posts.find(p => p.id === selectedPost.id); if (fresh) setSelectedPost(fresh); }
  }

  async function toggleFollow(userId: string) {
    if (!supabase || !session || userId === session.user.id) return;
    const exists = following.includes(userId);
    if (exists) await supabase.from("follows").delete().eq("follower_id", session.user.id).eq("following_id", userId);
    else await supabase.from("follows").insert({ follower_id: session.user.id, following_id: userId });
    setFollowing(prev => exists ? prev.filter(x => x !== userId) : [...prev, userId]);
  }

  async function runSearch(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !searchText.trim()) return;
    const { data, error } = await supabase.from("profiles").select("id,username,display_name,avatar_url,bio").ilike("username", `%${searchText.trim()}%`).limit(20);
    if (error) setNotice(error.message); else setSearchUsers((data || []) as Profile[]);
  }

  async function reportPost(postId: string) {
    if (!supabase || !session) return;
    const reason = window.prompt("Кратко укажите причину жалобы:");
    if (!reason?.trim()) return;
    const { error } = await supabase.from("reports").insert({ reporter_id: session.user.id, target_type: "post", target_id: postId, reason: reason.trim() });
    setNotice(error ? error.message : "Жалоба отправлена модераторам. Спасибо.");
  }

  async function loadAdmin() {
    if (!supabase || profile?.role !== "admin") return;
    const { data, error } = await supabase.from("posts").select("*,profiles(id,username,display_name,avatar_url,bio)").eq("status", "pending").order("created_at");
    if (error) setNotice(error.message); else setAdminPosts((data || []) as Post[]);
  }

  async function moderate(postId: string, status: "published" | "rejected") {
    if (!supabase) return;
    const { error } = await supabase.from("posts").update({ status }).eq("id", postId);
    if (error) setNotice(error.message); else { setAdminPosts(prev => prev.filter(p => p.id !== postId)); await loadFeed(); }
  }

  const ownPublished = useMemo(() => posts.filter(p => p.user_id === session?.user.id).length, [posts, session]);
  const needsConfig = !isConfigured;

  if (needsConfig) return <div className="setup"><div className="brand">ЕТОК</div><h1>Подключите сервер ЕТОК</h1><p>Интерфейс готов. Чтобы включить регистрацию, общую ленту и загрузку файлов, создайте проект Supabase и заполните файл <code>.env</code>.</p><ol><li>Создайте проект Supabase.</li><li>Выполните SQL из папки <code>supabase/schema.sql</code>.</li><li>Создайте файл <code>.env</code> по образцу <code>.env.example</code>.</li><li>Перезапустите сайт командой <code>npm run dev</code>.</li></ol><p className="muted">Не вставляйте service_role key в браузер. Используйте только публичный anon/publishable key.</p></div>;

  if (!session) return <main className="auth-page"><section className="auth-card"><div className="brand">ЕТОК</div><p className="tagline">Короткие видео. Настоящие истории.</p><div className="auth-switch"><button className={authMode === "login" ? "selected" : ""} onClick={() => setAuthMode("login")}>Войти</button><button className={authMode === "signup" ? "selected" : ""} onClick={() => setAuthMode("signup")}>Регистрация</button></div><form onSubmit={authenticate}>{authMode === "signup" && <label>Имя пользователя<input value={authUsername} onChange={e => setAuthUsername(e.target.value)} placeholder="например, etok_user" required /></label>}<label>Электронная почта<input type="email" value={authEmail} onChange={e => setAuthEmail(e.target.value)} placeholder="name@example.com" required /></label><label>Пароль<input type="password" minLength={8} value={authPassword} onChange={e => setAuthPassword(e.target.value)} placeholder="Не менее 8 символов" required /></label><button className="primary full" disabled={busy}>{busy ? <Loader2 className="spin"/> : authMode === "login" ? "Войти в ЕТОК" : "Создать аккаунт"}</button></form>{notice && <p className="notice">{notice}</p>}<p className="fineprint">Используя ЕТОК, соблюдайте правила сообщества. Не публикуйте личные данные и чужие материалы без разрешения.</p></section></main>;

  return <div className="app-shell">
    <header className="topbar"><button className="wordmark" onClick={() => setTab("feed")}>ЕТОК</button><div className="top-actions"><button className="round" onClick={() => setTab("search")} aria-label="Поиск"><Search/></button><button className="round accent" onClick={() => setShowComposer(true)} aria-label="Создать"><Plus/></button></div></header>
    <div className="layout">
      <aside className="sidebar"><button className={tab === "feed" ? "side-active" : ""} onClick={() => setTab("feed")}><Home/>Лента</button><button className={tab === "search" ? "side-active" : ""} onClick={() => setTab("search")}><Search/>Поиск</button><button onClick={() => setShowStoryComposer(true)}><ImageIcon/>История</button><button onClick={() => setShowComposer(true)}><Plus/>Создать еток</button><button className={tab === "profile" ? "side-active" : ""} onClick={() => setTab("profile")}><UserRound/>Профиль</button>{profile?.role === "admin" && <button className={tab === "admin" ? "side-active" : ""} onClick={() => {setTab("admin"); void loadAdmin();}}><ShieldCheck/>Модерация</button>}<div className="sidebar-bottom"><button onClick={signOut}><LogOut/>Выйти</button></div></aside>
      <main className="main-content">
        {tab === "feed" && <><div className="section-title"><div><h1>Лента</h1><p>Свежие публикации сообщества ЕТОК</p></div><button className="primary" onClick={() => setShowComposer(true)}><Plus size={17}/> Создать</button></div>
          <div className="stories-row"><button className="story-chip add" onClick={() => setShowStoryComposer(true)}><span>＋</span><small>Ваша история</small></button>{stories.map(s => <button className="story-chip" key={s.id} onClick={() => { if (s.media_url) window.open(s.media_url, "_blank", "noopener"); else window.alert(s.text || "История"); }}><span>{initials(s.profiles?.username)}</span><small>{s.profiles?.username || "Пользователь"}</small></button>)}</div>
          {loading ? <div className="loading"><Loader2 className="spin"/> Загружаем ленту…</div> : posts.length === 0 ? <div className="empty"><Video/><h2>Пока нет публикаций</h2><p>Будьте первым, кто поделится видео в ЕТОК.</p><button className="primary" onClick={() => setShowComposer(true)}>Опубликовать видео</button></div> : <div className="feed-grid">{posts.map(post => <article className="post-card" key={post.id}><div className="media-frame">{post.media_type === "video" ? <video src={post.media_url} controls playsInline preload="metadata"/> : <img src={post.media_url} alt={post.caption}/>}</div><div className="post-body"><div className="post-author"><span className="avatar">{initials(post.profiles?.username)}</span><div><b>@{post.profiles?.username || "пользователь"}</b><small>{niceDate(post.created_at)}</small></div><button className="report" title="Пожаловаться" onClick={() => void reportPost(post.id)}><Flag size={16}/></button></div><p>{post.caption}</p><div className="post-actions"><button onClick={() => void toggleLike(post)} className={(post.likes || []).some(x => x.user_id === session.user.id) ? "liked" : ""}><Heart size={18}/>{post.likes?.length || 0}</button><button onClick={() => setSelectedPost(post)}><MessageCircle size={18}/>{post.comments?.length || 0}</button></div></div></article>)}</div>}
        </>}
        {tab === "search" && <section className="panel"><h1>Поиск пользователей</h1><form className="search-form" onSubmit={runSearch}><input value={searchText} onChange={e => setSearchText(e.target.value)} placeholder="Введите имя пользователя…"/><button className="primary"><Search size={17}/> Найти</button></form><div className="user-results">{searchUsers.map(u => <div className="user-result" key={u.id}><span className="avatar">{initials(u.username)}</span><div><b>@{u.username}</b><small>{u.display_name || ""}</small></div>{u.id !== session.user.id && <button className="secondary small" onClick={() => void toggleFollow(u.id)}>{following.includes(u.id) ? "Вы подписаны" : "Подписаться"}</button>}</div>)}</div></section>}
        {tab === "profile" && <section className="panel profile-panel"><div className="profile-avatar">{initials(profile?.username)}</div><h1>@{profile?.username || session.user.email?.split("@")[0]}</h1><p>{profile?.bio || "Добро пожаловать в ЕТОК!"}</p><div className="stats"><div><b>{myPosts.length}</b><small>публикаций</small></div><div><b>{ownPublished}</b><small>в ленте</small></div><div><b>{following.length}</b><small>подписок</small></div></div><button className="secondary" onClick={signOut}><LogOut size={16}/> Выйти из аккаунта</button><h2>Мои публикации</h2><div className="feed-grid">{myPosts.map(p => <article className="post-card" key={p.id}><div className="media-frame">{p.media_type === "video" ? <video src={p.media_url} controls playsInline/> : <img src={p.media_url} alt={p.caption}/>}</div><div className="post-body"><p>{p.caption}</p><span className={`status ${p.status}`}>{p.status === "published" ? "Опубликовано" : p.status === "pending" ? "На проверке" : "Отклонено"}</span></div></article>)}</div></section>}
        {tab === "admin" && <section className="panel"><h1><ShieldCheck/> Модерация</h1><p className="muted">Проверяйте публикации перед появлением в общей ленте.</p><div className="feed-grid">{adminPosts.map(p => <article className="post-card" key={p.id}><div className="media-frame">{p.media_type === "video" ? <video src={p.media_url} controls/> : <img src={p.media_url} alt={p.caption}/>}</div><div className="post-body"><b>@{p.profiles?.username}</b><p>{p.caption}</p><div className="post-actions"><button className="approve" onClick={() => void moderate(p.id, "published")}><CheckCircle2/> Одобрить</button><button className="reject" onClick={() => void moderate(p.id, "rejected")}><X/> Отклонить</button></div></div></article>)}</div>{adminPosts.length === 0 && <div className="empty"><Clock3/><h2>Очередь пуста</h2><p>Новых публикаций на проверку нет.</p></div>}</section>}
      </main>
      <aside className="rightbar"><div className="profile-mini"><span className="avatar">{initials(profile?.username)}</span><div><b>@{profile?.username}</b><small>Ваш профиль</small></div></div><div className="tip"><ShieldCheck/><b>Безопасное сообщество</b><p>Не делитесь адресом, телефоном, паролями и другой личной информацией. Сообщайте о контенте, нарушающем правила.</p></div><p className="copyright">ЕТОК · {new Date().getFullYear()}<br/>Демонстрационная версия платформы</p></aside>
    </div>
    <nav className="mobile-nav"><button onClick={() => setTab("feed")}><Home/>Лента</button><button onClick={() => setTab("search")}><Search/>Поиск</button><button onClick={() => setShowComposer(true)}><Plus/>Создать</button><button onClick={() => setTab("profile")}><UserRound/>Профиль</button></nav>
    {notice && <div className="toast" onClick={() => setNotice("")}>{notice}<button><X size={14}/></button></div>}
    {showComposer && <div className="modal-backdrop" onClick={() => setShowComposer(false)}><form className="modal" onClick={e => e.stopPropagation()} onSubmit={uploadPost}><div className="modal-head"><h2>Новый еток</h2><button type="button" onClick={() => setShowComposer(false)}><X/></button></div><label className="upload-area"><Video/><b>Выберите видео или фото</b><span>{uploadFile?.name || "MP4, WebM, JPG, PNG · до 150 МБ"}</span><input type="file" accept="video/*,image/*" onChange={e => setUploadFile(e.target.files?.[0] || null)} required/></label><label>Описание<textarea value={caption} onChange={e => setCaption(e.target.value)} maxLength={500} placeholder="Расскажите о публикации…" required/></label><p className="muted tiny">Новая публикация сначала попадёт на проверку модератору.</p><button className="primary full" disabled={busy || !uploadFile}>{busy ? "Загрузка…" : "Отправить на проверку"}</button></form></div>}
    {showStoryComposer && <div className="modal-backdrop" onClick={() => setShowStoryComposer(false)}><form className="modal" onClick={e => e.stopPropagation()} onSubmit={publishStory}><div className="modal-head"><h2>Новая история</h2><button type="button" onClick={() => setShowStoryComposer(false)}><X/></button></div><label>Текст<textarea value={storyText} onChange={e => setStoryText(e.target.value)} maxLength={300} placeholder="Что нового?"/></label><label className="upload-area"><ImageIcon/><b>Добавить фото (необязательно)</b><span>{storyFile?.name || "JPG, PNG, WebP"}</span><input type="file" accept="image/*" onChange={e => setStoryFile(e.target.files?.[0] || null)}/></label><p className="muted tiny">Истории автоматически исчезают через 24 часа.</p><button className="primary full" disabled={busy}>{busy ? "Публикация…" : "Опубликовать историю"}</button></form></div>}
    {selectedPost && <div className="modal-backdrop" onClick={() => setSelectedPost(null)}><section className="modal" onClick={e => e.stopPropagation()}><div className="modal-head"><h2>Комментарии</h2><button onClick={() => setSelectedPost(null)}><X/></button></div><div className="comments">{(posts.find(p => p.id === selectedPost.id)?.comments || []).map(c => <div className="comment" key={c.id}><b>@{c.profiles?.username || "пользователь"}</b><p>{c.body}</p></div>)}</div><form className="comment-form" onSubmit={addComment}><input value={commentText} onChange={e => setCommentText(e.target.value)} placeholder="Написать комментарий…" maxLength={500}/><button className="primary"><Send size={17}/></button></form></section></div>}
  </div>;
}
