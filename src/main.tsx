import { StrictMode, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { submitFeedback, getAdminMetrics, cancelBooking, rescheduleBooking, changeTokenPriority, reassignToken, type AdminMetrics, bookToken, getOffices, getServices, trackToken, type Office, type Service, loginStaff, getStaffQueue, callStaffNext, updateStaffToken, updateStaffCounter, type StaffSession, type QueueToken } from './api'
import {
  Activity, ArrowRight, Bell, Building2, CalendarDays, CheckCircle2, ChevronDown,
  Clock3, FileText, LayoutDashboard, LifeBuoy, Menu, Pause, Play, Plus, Search,
  Settings, ShieldCheck, Ticket, UserRound, Users, X, Zap
} from 'lucide-react'
import './styles.css'
import { getNotifications, notificationConfig, type NotificationJob, getCounters, getManagement, getAudit, changeManagement, type Counter, type ManagementData, type ManagementService, type AuditEntry } from './api'

type View = 'overview' | 'booking' | 'track' | 'staff' | 'reports' | 'offices' | 'access' | 'audit'
type AdminSessionProps = { session: StaffSession | null; setSession: (session: StaffSession | null) => void }
const viewLabels: Record<View, string> = {overview:'Overview', booking:'Book a token', track:'Track token', staff:'Staff operations', reports:'Reports & analytics', offices:'Offices & services', access:'Staff access', audit:'Audit log'}

type TokenStatus = 'Waiting' | 'Called' | 'In service' | 'Completed' | 'Cancelled'
type Token = { id: string; number: string; name: string; service: string; office: string; status: TokenStatus; wait: number; created: string }

const services = [
  { name: 'Income Certificate', desc: 'Apply for or verify an income certificate', duration: '15 min', color: 'blue', open: '12 slots left' },
  { name: 'Property Registration', desc: 'Register property transfers and documents', duration: '30 min', color: 'purple', open: '8 slots left' },
  { name: 'Birth Certificate', desc: 'New applications and certified copies', duration: '10 min', color: 'green', open: '18 slots left' },
]

function App() {
  const [view, setView] = useState<View>('overview')
  const [adminSession, setAdminSession] = useState<StaffSession | null>(null)
  useEffect(() => { setSidebarOpen(false) }, [view])
  const [tokens, setTokens] = useState<Token[]>([])
  const [availableOffices, setAvailableOffices] = useState<Office[]>([])
  const [availableServices, setAvailableServices] = useState<Service[]>([])
  const [bookingBusy, setBookingBusy] = useState(false)
  const pendingBooking = useRef<{signature:string; key:string} | null>(null)
  const bookingInFlight = useRef(false)
  const [office, setOffice] = useState('Central District Office')
  const [selectedService, setSelectedService] = useState('')
  const [bookingName, setBookingName] = useState('')
  const [contact,setContact] = useState({email:'',phone:'',consent:false})
  const [channels,setChannels] = useState({email:false,sms:false})
  useEffect(()=>{notificationConfig().then(setChannels).catch(()=>{})},[])
  const [reference, setReference] = useState('')
  const [notice, setNotice] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [counterPaused, setCounterPaused] = useState(false)

  useEffect(() => {
    getOffices().then(items => {
      setAvailableOffices(items)
      if (items.length) setOffice(items[0].name)
    }).catch(error => setNotice(`Cannot load offices: ${String(error)}`))
  }, [])
  useEffect(() => {
    const selected = availableOffices.find(item => item.name === office)
    if (!selected) { setAvailableServices([]); return }
    let cancelled = false
    setAvailableServices([])
    getServices(selected.id).then(items => {
      if (!cancelled) {
        setAvailableServices(items)
        setSelectedService(previous => items.some(item => item.id === previous) ? previous : items[0]?.id || '')
      }
    }).catch(error => { if (!cancelled) setNotice(`Cannot load services: ${String(error)}`) })
    return () => { cancelled = true }
  }, [availableOffices, office, view])

  const persist = (next: Token[]) => {
    setTokens(next)
    // Local booking receipts only; the API is the source of truth.
  }
  const waiting = tokens.filter(t => t.status === 'Waiting')
  const active = tokens.find(t => t.status === 'Called' || t.status === 'In service')
  const completedToday = tokens.filter(t => t.status === 'Completed').length
  const avgWait = Math.round(tokens.filter(t => t.status === 'Waiting').reduce((a, t) => a + t.wait, 0) / Math.max(waiting.length, 1))

  const book = async () => {
    if (bookingInFlight.current) return
    if (bookingName.trim().length < 2) { setNotice('Enter a citizen name of at least two characters.'); return }
    const selectedOffice = availableOffices.find(item => item.name === office)
    const service = availableServices.find(item => item.id === selectedService)
    if (!selectedOffice || !service) { setNotice('Choose an available office and service from the server.'); return }
    if(contact.consent && !((channels.email&&contact.email.trim())||(channels.sms&&contact.phone.trim()))) {setNotice('Enter an available email or phone for notification consent, or uncheck consent.');return}
    bookingInFlight.current = true
    setBookingBusy(true)
    setNotice('Submitting booking...')
    try {
      const payload = { officeId: selectedOffice.id, serviceId: service.id, citizenName: bookingName.trim(), ...(contact.consent?{notificationConsent:true,...(channels.email&&contact.email.trim()?{citizenEmail:contact.email.trim()}:{}),...(channels.sms&&contact.phone.trim()?{citizenPhone:contact.phone.trim()}:{} )}:{}), }
      const signature = JSON.stringify(payload)
      if (pendingBooking.current?.signature !== signature) pendingBooking.current = {signature, key:crypto.randomUUID()}
      const response = await bookToken({...payload, idempotencyKey: pendingBooking.current.key})
      pendingBooking.current = null
      const data = response.data
      const trackingReference = data.trackingReference
      const token: Token = {
        id: data.id,
        number: trackingReference,
        name: bookingName.trim(), service: service.name, office: selectedOffice.name,
        status: 'Waiting',
        wait: typeof data.estimatedWaitMinutes === 'number' ? data.estimatedWaitMinutes : 0,
        created: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      }
      persist([...tokens, token])
      setReference(trackingReference)
      setBookingName('');setContact({email:'',phone:'',consent:false})
      setNotice(`Booking confirmed. Tracking reference: ${trackingReference}`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Booking failed. Please try again.')
    } finally { bookingInFlight.current = false; setBookingBusy(false) }
  }
  const callNext = () => {
    if (counterPaused) { setNotice('Counter is paused. Resume it before calling the next token.'); return }
    if (active) { setNotice('Complete the active token before calling another.'); return }
    const next = waiting[0]
    if (!next) { setNotice('No eligible tokens are waiting.'); return }
    persist(tokens.map(t => t.id === next.id ? { ...t, status: 'Called', wait: 0 } : t)); setNotice(`${next.number} has been called to Counter 03.`)
  }
  const transition = (status: TokenStatus) => {
    if (!active) return
    persist(tokens.map(t => t.id === active.id ? { ...t, status } : t))
    setNotice(`${active.number} marked ${status.toLowerCase()}.`)
  }

  return <div className="app-shell"><a className="skip-link" href="#main-content">Skip to main content</a>
    <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
      <div className="brand"><div className="brand-mark"><Zap size={19} fill="currentColor" /></div><div><strong>CivicFlow</strong><span>Queue management</span></div><button aria-label="Close navigation" className="mobile-close" onClick={() => setSidebarOpen(false)}><X size={18} /></button></div>
      <div className="workspace"><span className="eyebrow">Workspace</span><div className="office-switch"><Building2 size={16} /><span>{office || "Select office in booking"}</span></div></div>
      <nav>
        <span className="eyebrow nav-label">Main menu</span>
        <NavItem icon={<LayoutDashboard size={18} />} label="Overview" active={view === 'overview'} onClick={() => setView('overview')} />
        <NavItem icon={<Ticket size={18} />} label="Book a token" active={view === 'booking'} onClick={() => setView('booking')} />
        <NavItem icon={<Search size={18} />} label="Track token" active={view === 'track'} onClick={() => setView('track')} />
        <NavItem icon={<Users size={18} />} label="Staff operations" active={view === 'staff'} onClick={() => setView('staff')} />
        <NavItem icon={<Activity size={18} />} label="Reports & analytics" active={view === 'reports'} onClick={() => setView('reports')} />
        <span className="eyebrow nav-label">Management</span>
        <NavItem icon={<Building2 size={18} />} label="Offices & services" active={view === 'offices'} onClick={() => setView('offices')} />
        <NavItem icon={<ShieldCheck size={18} />} label="Staff access" active={view === 'access'} onClick={() => setView('access')} />
        <NavItem icon={<FileText size={18} />} label="Audit log" active={view === 'audit'} onClick={() => setView('audit')} />
      </nav>
      <div className="sidebar-bottom"><div className="profile"><div className="avatar">CF</div><div><strong>CivicFlow</strong><span>Citizen portal</span></div></div></div>
    </aside>
    <main className="main" id="main-content" tabIndex={-1}>
      <header className="topbar"><button aria-label="Open navigation" aria-expanded={sidebarOpen} className="menu-btn" onClick={() => setSidebarOpen(true)}><Menu size={21} /></button><div className="breadcrumbs"><span>Workspace</span><b>/</b><strong>{viewLabels[view]}</strong></div><div className="top-actions"><span className="secure-note"><ShieldCheck size={15} /> Secure token tracking</span></div></header>
      {import.meta.env.VITE_PUBLIC_DEMO === 'true' && <div role="note" style={{padding:'10px 20px',background:'#fff3cd',color:'#664d03',fontSize:14}}>Educational demonstration only — not an official government service. Use fictional names and test data.</div>}
      {notice && <div className="toast" role="status"><CheckCircle2 size={17} />{notice}<button aria-label="Dismiss notification" onClick={() => setNotice('')}><X size={15} /></button></div>}
      {view === 'overview' && <Overview tokens={tokens} waiting={waiting} completedToday={completedToday} avgWait={avgWait} setView={setView} session={adminSession} setSession={setAdminSession} />}
      {view === 'booking' && <Booking contact={contact} setContact={setContact} channels={channels} office={office} setOffice={setOffice} selectedService={selectedService} setSelectedService={setSelectedService} bookingName={bookingName} setBookingName={setBookingName} book={book} bookingBusy={bookingBusy} availableOffices={availableOffices} availableServices={availableServices} reference={reference} setView={setView} />}
      {view === 'track' && <Track initialReference={reference} />}
      {view === 'staff' && <StaffConsole />}
      {view === 'reports' && <Reports session={adminSession} setSession={setAdminSession} />}
      {(view === 'offices' || view === 'access' || view === 'audit') && <Management key={view} view={view} session={adminSession} setSession={setAdminSession} />}
    </main>
  </div>
}

function NavItem({ icon, label, active, onClick }: { icon: React.ReactNode; label: string; active?: boolean; onClick?: () => void }) {
  return <button aria-current={active?"page":undefined} className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}>{icon}<span>{label}</span></button>
}
function PageTitle({ eyebrow, title, children }: { eyebrow: string; title: string; children?: React.ReactNode }) {
  return <div className="page-title"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1></div>{children}</div>
}
function Overview({ tokens, waiting, setView, session, setSession }: AdminSessionProps & { tokens: Token[]; waiting: Token[]; completedToday: number; avgWait: number; setView: (v: 'booking' | 'track' | 'staff') => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null)
  const [queue, setQueue] = useState<QueueToken[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const refresh = async (token: string) => {
    try {
      const [latestMetrics, latestQueue] = await Promise.all([getAdminMetrics(token), getStaffQueue(token)])
      setMetrics(latestMetrics); setQueue(latestQueue); setError('')
    } catch (err) { setError(err instanceof Error ? err.message : 'Dashboard refresh failed') }
  }
  useEffect(() => {
    if (!session) return
    void refresh(session.accessToken)
    const interval = window.setInterval(() => void refresh(session.accessToken), 15000)
    return () => window.clearInterval(interval)
  }, [session])
  const signIn = async () => {
    if (busy) return
    setBusy(true); setError('')
    try {
      const next = await loginStaff(email.trim(), password)
      if (next.user.role !== 'ADMIN') { setError('Administrator access is required for office-wide analytics.'); return }
      setSession(next); setPassword('')
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to sign in') }
    finally { setBusy(false) }
  }
  const waitingCount = metrics?.waiting ?? 0
  const activeCount = queue.filter(item => item.status === 'CALLED' || item.status === 'IN_PROGRESS').length
  const completion = metrics?.completionRate ?? 0
  const waitingShare = metrics?.issued ? Math.min(100, waitingCount / metrics.issued * 100) : 0
  return <div className="content"><PageTitle eyebrow="CivicFlow · operations workspace" title={session ? `Welcome, ${session.user.name}` : 'CivicFlow overview'}><button className="primary-btn" onClick={() => setView('booking')}><Plus size={17} /> Book a token</button></PageTitle>
    <div className="status-banner"><div className="live-pulse"><i />{session && metrics ? 'Live database' : 'Citizen portal'}</div><strong>{session ? 'Office operations dashboard' : 'Queue management made simple'}</strong><span>{session ? 'Verified office-wide figures · refreshes every 15 seconds' : 'Book and track your token. Sign in as an administrator for live office analytics.'}</span><button onClick={() => setView('staff')}>Staff console <ArrowRight size={15} /></button></div>
    {session ? <>
      <section className="metrics"><Metric icon={<Ticket />} label="Tokens issued" value={metrics?.issued ?? '—'} change="Office total" tone="blue" /><Metric icon={<Users />} label="Waiting in queue" value={metrics?.waiting ?? '—'} change={`${metrics?.scheduled ?? 0} scheduled for later`} tone="orange" /><Metric icon={<CheckCircle2 />} label="Completed" value={metrics?.completed ?? '—'} change="Office total" tone="green" /><Metric icon={<Activity />} label="Completion rate" value={metrics ? `${completion}%` : '—'} change="All-time rate" tone="purple" /></section>
      <div className="grid-main"><section className="card queue-card"><div className="card-heading"><div><h2>Live queue overview</h2><p>Current activity from PostgreSQL</p></div><button className="text-btn" onClick={() => void refresh(session.accessToken)}>Refresh <ArrowRight size={15} /></button></div><div className="queue-visual"><div className="queue-ring" style={{ borderTopColor: '#2375c6', borderRightColor: waitingShare ? '#67a9e8' : '#e7f1fa' }}><strong>{metrics?.waiting ?? '—'}</strong><span>waiting</span></div><div className="queue-legend"><Legend color="blue" label="Waiting" value={String(waitingCount)} /><Legend color="purple" label="Called / serving" value={String(activeCount)} /><Legend color="green" label="Completed" value={String(metrics?.completed ?? '—')} /></div></div><div className="dashboard-progress"><span>Completed: {completion}% of issued tokens</span><div className="progress"><i className="green" style={{width: `${completion}%`}} /></div></div></section>
      <section className="card"><div className="card-heading"><div><h2>Service flow</h2><p>How a token moves through CivicFlow</p></div></div><div className="flow-steps"><div><span>01</span><strong>Booked</strong><small>Reference generated</small></div><ArrowRight size={17}/><div><span>02</span><strong>Waiting</strong><small>Queue position</small></div><ArrowRight size={17}/><div><span>03</span><strong>Called</strong><small>Counter assigned</small></div><ArrowRight size={17}/><div><span>04</span><strong>Served</strong><small>Completion recorded</small></div></div><div className="dashboard-summary"><div><span>Active tokens</span><strong>{queue.length}</strong></div><div><span>Cancelled</span><strong>{metrics?.cancelled ?? '—'}</strong></div></div></section></div>
      <section className="card table-card"><div className="card-heading"><div><h2>Live queue records</h2><p>Current waiting, called and in-service tokens; no citizen names exposed</p></div><button className="text-btn" onClick={() => setView('staff')}>Manage queue <ArrowRight size={15}/></button></div><div className="table-scroll"><table><thead><tr><th>Tracking reference</th><th>Status</th><th>Estimated wait</th></tr></thead><tbody>{queue.slice(0, 12).map(item => <tr key={item.id}><td><strong>{item.trackingReference}</strong></td><td><Status status={item.status === 'IN_PROGRESS' ? 'In service' : item.status === 'CALLED' ? 'Called' : 'Waiting'}/></td><td>{item.estimatedWaitMinutes==null?'Unavailable':`${item.estimatedWaitMinutes} min`}</td></tr>)}{queue.length === 0 && <tr><td colSpan={3}>No active queue records.</td></tr>}</tbody></table></div></section>
      <button className="secondary-btn dashboard-signout" onClick={() => { setSession(null); setMetrics(null); setQueue([]) }}>Sign out of dashboard</button>
    </> : <>
      <section className="metrics"><Metric icon={<Ticket />} label="Book a token" value="Online" change="Verified booking" tone="blue" /><Metric icon={<Search />} label="Track progress" value="Live" change="Reference lookup" tone="green" /><Metric icon={<ShieldCheck />} label="Staff access" value="Secure" change="Authorized operators" tone="purple" /><Metric icon={<Activity />} label="Office analytics" value="Private" change="Admin-only data" tone="orange" /></section>
      <div className="grid-main"><section className="card"><div className="card-heading"><div><h2>How CivicFlow works</h2><p>From booking to completed service</p></div></div><div className="flow-steps"><div><span>01</span><strong>Choose</strong><small>Office and service</small></div><ArrowRight size={17}/><div><span>02</span><strong>Book</strong><small>Get a reference</small></div><ArrowRight size={17}/><div><span>03</span><strong>Track</strong><small>Monitor status</small></div><ArrowRight size={17}/><div><span>04</span><strong>Visit</strong><small>Receive service</small></div></div><div className="dashboard-actions"><button className="primary-btn" onClick={() => setView('booking')}>Book now <ArrowRight size={15}/></button><button className="secondary-btn" onClick={() => setView('track')}>Track token</button></div></section>
      <section className="card form-card"><div className="card-heading"><div><h2>Administrator dashboard</h2><p>Sign in to view verified statistics, flow and records</p></div><ShieldCheck size={19}/></div><label>Email<input type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} /></label><label>Password<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} /></label><button className="primary-btn dashboard-login" disabled={busy || !email || !password} onClick={() => void signIn()}>{busy ? 'Signing in…' : 'Open live dashboard'}</button></section></div>
      <section className="card table-card"><div className="card-heading"><div><h2>Recent bookings on this device</h2><p>Local receipts only · office-wide records require admin sign-in</p></div><button className="text-btn" onClick={() => setView('track')}>Track a token <ArrowRight size={15}/></button></div>{tokens.length ? <TokenTable tokens={tokens.slice(0, 8)} /> : <p>No tokens booked in this browser session yet.</p>}</section>
    </>}
    {error && <section className="card"><p role="alert">{error}</p></section>}
  </div>
}
function Metric({ icon, label, value, change, tone }: { icon: React.ReactNode; label: string; value: string | number; change: string; tone: string }) { return <div className="metric"><div className={`metric-icon ${tone}`}>{icon}</div><div><span>{label}</span><strong>{value}</strong><small>{change}</small></div></div> }
function Legend({ color, label, value }: { color: string; label: string; value: string }) { return <div><i className={color} /><span>{label}</span><strong>{value}</strong></div> }
function TokenTable({ tokens }: { tokens: Token[] }) { return <div className="table-scroll"><table><thead><tr><th>Token</th><th>Citizen</th><th>Service</th><th>Booked at</th><th>Status</th><th /></tr></thead><tbody>{tokens.map(t => <tr key={t.id}><td><strong>{t.number}</strong></td><td>{t.name}</td><td>{t.service}</td><td>{t.created}</td><td><Status status={t.status} /></td><td /></tr>)}</tbody></table></div> }
function Status({ status }: { status: TokenStatus }) { return <span className={`status ${status.toLowerCase().replace(' ', '-')}`}><i />{status}</span> }
function Booking({ contact,setContact,channels,office, setOffice, selectedService, setSelectedService, bookingName, setBookingName, book, bookingBusy, availableOffices, availableServices, reference, setView }: { contact:{email:string;phone:string;consent:boolean};setContact:(v:{email:string;phone:string;consent:boolean})=>void;channels:{email:boolean;sms:boolean};office: string; setOffice: (v: string) => void; selectedService: string; setSelectedService: (v: string) => void; bookingName: string; setBookingName: (v: string) => void; book: () => void; bookingBusy: boolean; availableOffices: Office[]; availableServices: Service[]; reference: string; setView: (v: 'track') => void }) {
  return <div className="content narrow"><PageTitle eyebrow="Citizen services" title="Book a token"><span className="secure-note"><ShieldCheck size={15} /> No account required</span></PageTitle>{reference && <div className="success-panel"><CheckCircle2 size={25} /><div><strong>Token {reference} booked successfully</strong><span>Save this reference to track the queue in real time.</span></div><button onClick={() => setView('track')}>Track token <ArrowRight size={15} /></button></div>}<section className="card form-card"><div className="step-heading"><span>01</span><div><h2>Choose your office</h2><p>Select the office you want to visit.</p></div></div><select aria-label="Government office" value={office} onChange={e => setOffice(e.target.value)}>{availableOffices.map(item => <option key={item.id} value={item.name}>{item.name}</option>)}</select><div className="step-heading second"><span>02</span><div><h2>Select a service</h2><p>Choose the service you need today.</p></div></div><div className="booking-services">{availableServices.map(s => <button key={s.id} className={`booking-service ${selectedService === s.id ? 'selected' : ''}`} onClick={() => setSelectedService(s.id)}><div className="service-icon blue"><Ticket size={18} /></div><div><strong>{s.name}</strong><span>{s.department?.name || s.description || "Citizen service"}</span><small><Clock3 size={13} /> {s.averageDurationMinutes} min average</small>{!!s.schedules?.length&&<small>{s.schedules.map(h=>`${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][h.weekday]} ${h.opensAt}–${h.closesAt}`).join(' · ')} ({s.department?.office.timezone||'office time'})</small>}</div><div className="radio">{selectedService === s.id && <i />}</div></button>)}</div><div className="step-heading second"><span>03</span><div><h2>Citizen details</h2><p>Only the minimum information needed for this booking.</p></div></div><label>Full name<input value={bookingName} onChange={e => setBookingName(e.target.value)} placeholder="Enter citizen name" /></label><div className="notification-options"><h3>Optional token alerts</h3>{channels.email||channels.sms?<><p>Consent to transactional updates about this booking. Contact details are not shown in the queue.</p><label className="notification-consent"><input type="checkbox" checked={contact.consent} onChange={e=>setContact({...contact,consent:e.target.checked})}/> Send me token updates</label>{contact.consent&&<>{channels.email&&<label>Email address<input type="email" autoComplete="email" value={contact.email} onChange={e=>setContact({...contact,email:e.target.value})}/></label>}{channels.sms&&<label>Mobile number (international format)<input type="tel" autoComplete="tel" placeholder="+91 followed by your number" value={contact.phone} onChange={e=>setContact({...contact,phone:e.target.value})}/></label>}</>}</>:<p>SMS/email delivery is not configured. You can still track your token online.</p>}</div><div className="form-actions"><span><ShieldCheck size={15} /> Your information is kept private.</span><button className="primary-btn" disabled={bookingBusy || !availableServices.some(s => s.id === selectedService)} onClick={book}>{bookingBusy ? "Booking..." : "Confirm booking"} <ArrowRight size={16} /></button></div></section></div>
}
function Track({ initialReference }: { initialReference: string }) {
  const [query, setQuery] = useState(initialReference)
  const [reference, setReference] = useState(initialReference)
  const [found, setFound] = useState<Record<string, unknown> | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision,setRevision] = useState(0)
  const [newDate,setNewDate]=useState('')
  const [rating,setRating]=useState('')
  const [feedbackBusy,setFeedbackBusy]=useState(false)
  const [feedbackMessage,setFeedbackMessage]=useState('')
  useEffect(() => {
    if (!reference) return
    const controller = new AbortController()
    let timer: number | undefined
    const poll = async () => {
      try {
        const result = await trackToken(reference, controller.signal)
        if (controller.signal.aborted) return
        setFound(result); setError('')
        if (['WAITING','CALLED','IN_PROGRESS'].includes(String(result.status))) timer = window.setTimeout(poll,15000)
      } catch (err) {
        if (!controller.signal.aborted) { setError(err instanceof Error ? err.message : 'Unable to track token'); timer = window.setTimeout(poll,60000) }
      } finally { if (!controller.signal.aborted) setLoading(false) }
    }
    setLoading(true); void poll()
    return () => { controller.abort(); if(timer !== undefined) window.clearTimeout(timer) }
  },[reference,revision])
  const lookup = () => {
    const value=query.trim().toUpperCase()
    if(feedbackBusy)return
    if (!value) { setError('Enter your private tracking reference.'); return }
    setFound(null); setError(''); setRating(''); setFeedbackMessage(''); setReference(value); setRevision(n=>n+1)
  }
  const cancel = async () => {
    if(!found || busy || !window.confirm('Cancel this waiting token? This cannot be undone.'))return
    setBusy(true);setError('')
    try {await cancelBooking(String(found.id),String(found.trackingReference));setRevision(n=>n+1)}
    catch(err){setError(err instanceof Error?err.message:'Cancellation failed')}
    finally{setBusy(false)}
  }
  const reschedule=async(e:React.FormEvent)=>{e.preventDefault();if(!found||busy||!newDate||!window.confirm('Move your booking to the selected date? Your current queue position will be released.'))return;setBusy(true);setError('');try{await rescheduleBooking(String(found.id),String(found.trackingReference),newDate);setNewDate('');setRevision(n=>n+1)}catch(err){setError(err instanceof Error?err.message:'Unable to reschedule')}finally{setBusy(false)}}
  const rate=async(e:React.FormEvent)=>{e.preventDefault();if(!found||!rating||feedbackBusy)return;setFeedbackBusy(true);setFeedbackMessage('');try{await submitFeedback(String(found.id),String(found.trackingReference),Number(rating));setFeedbackMessage('Thank you for your feedback.');setRevision(n=>n+1)}catch(err){setFeedbackMessage(err instanceof Error?err.message:'Unable to submit feedback')}finally{setFeedbackBusy(false)}}
  return <div className="content narrow"><PageTitle eyebrow="Citizen services" title="Track your token"><span className="live-pill"><i /> Auto refresh · 15 sec</span></PageTitle>
    <section className="card track-search"><Search size={19}/><input aria-label="Private tracking reference" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')lookup()}} placeholder="Enter private reference, e.g. CF-..."/><button className="primary-btn" disabled={loading||busy||feedbackBusy} onClick={lookup}>{loading?'Checking…':'Track token'}</button></section>
    {error && <section className="card" role="alert"><p>{error}{found?' — displayed details may be out of date.':''}</p></section>}
    {found && <section className="card token-detail"><div className="token-detail-top"><div><span className="eyebrow">Tracking reference</span><h2>{String(found.trackingReference)}</h2></div><strong aria-live="polite">{String(found.status).replace(/_/g,' ')}</strong></div><div className="wait-highlight"><div><span>Estimated wait</span><strong>{found.estimatedWaitMinutes==null?'Unavailable':`${Number(found.estimatedWaitMinutes)} minutes`}</strong><small>{found.scheduled?'Your booking joins the queue on the scheduled date.':found.estimatedWaitMinutes==null?'No active counters. Check again later.':'Estimate may change as the queue moves.'}</small></div><div className="position"><span>Queue position</span><strong>{found.position==null?'—':`#${String(found.position)}`}</strong></div></div><div className="card-heading"><div><h2>{String(found.serviceName||'Citizen service')}</h2><p>Counter: {String(found.counterName||'Not assigned yet')}</p><p>Service date: {String(found.bookingDate||'—').slice(0,10)} {found.scheduled?'(scheduled)':''}</p>{Boolean(found.priority)&&<p>Priority booking</p>}<p>Updated: {found.estimateAt?new Date(String(found.estimateAt)).toLocaleTimeString():'—'}</p></div>{found.status==='WAITING'&&<button className="secondary-btn" disabled={busy||loading} onClick={()=>void cancel()}>{busy?'Please wait…':'Cancel booking'}</button>}</div>{found.status==='WAITING'&&<form className="exception-form" onSubmit={reschedule}><label>Reschedule to another service date (next 30 days)<input type="date" required value={newDate} onChange={e=>setNewDate(e.target.value)}/></label><button className="secondary-btn" disabled={busy||loading||!newDate}>Reschedule booking</button></form>}</section>}
    {found?.status==='COMPLETED'&&<section className="card feedback-card"><h2>How was your experience?</h2><p>Optional, one rating per completed booking. No comment or additional personal data is collected.</p>{found.feedbackSubmitted||feedbackMessage==='Thank you for your feedback.'?<p role="status">Thank you. Your rating has been recorded.</p>:<form onSubmit={rate}><fieldset disabled={feedbackBusy}><legend>Service satisfaction (1 = very poor, 5 = excellent)</legend><div className="rating-options">{[1,2,3,4,5].map(n=><label key={n}><input type="radio" name="rating" value={n} checked={rating===String(n)} onChange={()=>setRating(String(n))} required/>{n}</label>)}</div></fieldset><button className="primary-btn" disabled={!rating||feedbackBusy||loading}>Submit rating</button></form>}{feedbackMessage&&<p role="status">{feedbackMessage}</p>}</section>}
    {!found&&!error&&<section className="card"><p>{loading?'Retrieving your booking…':'Enter the private reference from your booking confirmation to check its current status.'}</p></section>}
  </div>
}
function Timeline({ done, active, label, time }: { done?: boolean; active?: boolean; label: string; time: string }) { return <div className={`timeline-item ${done ? 'done' : ''} ${active ? 'active' : ''}`}><div className="timeline-dot">{done && <CheckCircle2 size={15} />}</div><div><strong>{label}</strong><span>{time}</span></div></div> }
function StaffConsole() {
  const [session, setSession] = useState<StaffSession | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [queue, setQueue] = useState<QueueToken[]>([])
  const [counters, setCounters] = useState<Counter[]>([])
  const [counterId, setCounterId] = useState('')
  const [transferTo,setTransferTo]=useState('')
  const [transferReason,setTransferReason]=useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [refreshError, setRefreshError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const refresh = async (current: StaffSession) => {
    try {
      const [nextQueue, nextCounters] = await Promise.all([getStaffQueue(current.accessToken), getCounters(current.accessToken)])
      setQueue(nextQueue); setCounters(nextCounters)
      setCounterId(previous => nextCounters.some(c => c.id === previous && c.status !== 'INACTIVE') ? previous : nextCounters.find(c => c.status !== 'INACTIVE')?.id || '')
      setLoaded(true); setRefreshError('')
    } catch (err) { setLoaded(false); setRefreshError(err instanceof Error ? err.message : 'Unable to load queue') }
  }
  useEffect(() => {
    if (!session) return
    void refresh(session)
    const interval = window.setInterval(() => { void refresh(session) }, 10000)
    return () => window.clearInterval(interval)
  }, [session])
  const perform = async (operation: () => Promise<unknown>) => {
    if (!session || busy || !loaded) return
    setBusy(true); setError('')
    try { await operation(); await refresh(session) }
    catch (err) { setError(err instanceof Error ? err.message : 'Operation failed') }
    finally { setBusy(false) }
  }
  async function performLogin() {
    setBusy(true); setError('')
    try { const current = await loginStaff(email.trim(), password); setSession(current); setCounterId(current.user.counterId || ''); setPassword(''); setLoaded(false) }
    catch (err) { setError(err instanceof Error ? err.message : 'Sign-in failed') }
    finally { setBusy(false) }
  }
  if (!session) return <div className="content narrow"><PageTitle eyebrow="Restricted access" title="Staff sign in"/><section className="card form-card"><p>Sign in with your authorized staff or administrator account.</p><form onSubmit={e => {e.preventDefault(); void performLogin()}}><label>Email<input type="email" required autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></label><label>Password<input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>{error && <p role="alert" className="form-error">{error}</p>}<button className="primary-btn dashboard-login" disabled={busy}>Sign in</button></form></section></div>
  const selectedCounter = counters.find(c => c.id === counterId && c.status !== 'INACTIVE')
  const active = queue.find(item => item.counterId === selectedCounter?.id && (item.status === 'CALLED' || item.status === 'IN_PROGRESS'))
  const waiting = queue.filter(item => item.status === 'WAITING')
  const paused = selectedCounter?.status === 'PAUSED'
  return <div className="content"><PageTitle eyebrow="Authenticated staff console" title={`Welcome, ${session.user.name}`}>
    <button className="secondary-btn" onClick={() => { setSession(null); setQueue([]); setCounters([]); setLoaded(false); setError(''); setRefreshError('') }}>Sign out</button></PageTitle>
    {(error || refreshError) && <section className="card form-error" role="alert">{error || refreshError}</section>}
    <div className="staff-grid"><section className="card now-serving"><div className="card-heading"><div><h2>Now serving</h2><p>{selectedCounter?.name || 'No assigned counter'}</p></div><span className="live-pill">{loaded ? 'Backend queue' : 'Connecting…'}</span></div>
      {session.user.role === 'ADMIN' ? <label className="counter-picker">Service counter<select value={counterId} disabled={busy || !loaded} onChange={e => {setCounterId(e.target.value);setError('')}}><option value="">Choose counter</option>{counters.filter(c => c.status !== 'INACTIVE').map(c => <option key={c.id} value={c.id}>{c.name} · {c.status}</option>)}</select></label> : <p className="counter-picker">Assigned counter: <strong>{selectedCounter?.name || 'Not assigned'}</strong></p>}
      {loaded && !selectedCounter && <p role="alert">No available counter. Ask an administrator to assign one in Staff access.</p>}
      {active ? <div className="called-token"><span className="eyebrow">Current token</span><strong>{active.trackingReference}</strong><span>{active.status.replace('_', ' ')}</span><div className="called-actions"><button className="secondary-btn" disabled={busy || !loaded || active.status !== 'CALLED'} onClick={() => void perform(() => updateStaffToken(session.accessToken, active.id, 'start'))}>Start service</button><button className="primary-btn" disabled={busy || !loaded || active.status !== 'IN_PROGRESS'} onClick={() => void perform(() => updateStaffToken(session.accessToken, active.id, 'complete'))}>Complete</button>{active.status==='CALLED'&&<button className="secondary-btn" disabled={busy||!loaded} onClick={()=>{if(window.confirm('Mark this citizen as absent and release the counter?'))void perform(()=>updateStaffToken(session.accessToken,active.id,'skip'))}}>Skip / absent</button>}</div></div> : <div className="empty-state"><Ticket size={28}/><strong>{loaded ? 'No active token' : 'Loading queue…'}</strong></div>}
      {session.user.role==='ADMIN'&&active?.status==='CALLED'&&<form className="exception-form" onSubmit={e=>{e.preventDefault();void perform(async()=>{await reassignToken(session.accessToken,active.id,transferTo,transferReason.trim());setTransferTo('');setTransferReason('')})}}><label>Transfer to available counter<select required value={transferTo} onChange={e=>setTransferTo(e.target.value)}><option value="">Choose counter</option>{counters.filter(c=>c.id!==counterId&&c.status==='ACTIVE'&&!queue.some(t=>t.counterId===c.id&&t.status!=='WAITING')).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Reason<input required minLength={5} maxLength={250} value={transferReason} onChange={e=>setTransferReason(e.target.value)}/></label><button className="secondary-btn" disabled={busy||!loaded||!transferTo}>Reassign token</button></form>}
      <div className="counter-controls"><button disabled={busy || !loaded || !selectedCounter} onClick={() => selectedCounter && void perform(() => updateStaffCounter(session.accessToken, selectedCounter.id, !paused))}>{paused ? 'Resume counter' : 'Pause counter'}</button><button className="call-next" disabled={busy || !loaded || paused || !!active || !selectedCounter || !waiting.length} onClick={() => selectedCounter && void perform(() => callStaffNext(session.accessToken, selectedCounter.id))}>Call next token</button></div></section>
      <section className="card"><div className="card-heading"><h2>Waiting queue</h2><span>{loaded ? `${waiting.length} waiting` : 'Loading'}</span></div><div className="staff-queue">{waiting.map((item, i) => <div className="staff-row" key={item.id}><strong>{i + 1}</strong><div className="staff-token"><b>{item.trackingReference}</b><span>{item.priority?'Priority · Waiting':'Waiting'}</span>{session.user.role==='ADMIN'&&<button className="text-btn" disabled={busy||!loaded} onClick={()=>{const reason=window.prompt('Reason for changing priority (5–250 characters)');if(reason&&reason.trim().length>=5&&reason.length<=250)void perform(()=>changeTokenPriority(session.accessToken,item.id,!item.priority,reason.trim()))}}>{item.priority?'Remove priority':'Set priority'}</button>}</div><span className="queue-wait">{item.estimatedWaitMinutes==null?'Unavailable':`${item.estimatedWaitMinutes} min`}</span></div>)}{loaded && !waiting.length && <p>No tokens waiting.</p>}</div></section></div></div>
}
function Reports({session, setSession}: AdminSessionProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [metrics, setMetrics] = useState<AdminMetrics | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const refresh = async (accessToken: string) => {
    try { setMetrics(await getAdminMetrics(accessToken)); setError('') }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not load metrics') }
  }
  useEffect(() => {
    if (!session) return
    void refresh(session.accessToken)
    const interval = window.setInterval(() => void refresh(session.accessToken), 15000)
    return () => window.clearInterval(interval)
  }, [session])
  const signIn = async () => {
    setBusy(true); setError('')
    try {
      const next = await loginStaff(email, password)
      if (next.user.role !== 'ADMIN') { setError('Administrator access required.'); return }
      setSession(next); setPassword('')
    } catch (err) { setError(err instanceof Error ? err.message : 'Sign-in failed') }
    finally { setBusy(false) }
  }
  return <div className="content"><PageTitle eyebrow="Verified database reporting" title="Reports & analytics">
    {session && <button className="secondary-btn" onClick={() => { setSession(null); setMetrics(null) }}>Sign out</button>}
  </PageTitle>
    {!session ? <section className="card form-card"><h2>Administrator sign-in</h2><p>Real reporting data is restricted to authorized administrators.</p>
      <label>Email<input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label>Password<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
      <button className="primary-btn" disabled={busy} onClick={() => void signIn()}>{busy ? 'Signing in...' : 'Sign in'}</button></section>
    : metrics ? <><p>Office-wide totals from the backend. Automatically refreshed every 15 seconds; these are not limited to today.</p>
      <section className="metrics"><Metric icon={<Ticket />} label="Tokens issued" value={metrics.issued} change="All time" tone="blue" />
      <Metric icon={<Users />} label="Waiting" value={metrics.waiting} change={`${metrics.scheduled} scheduled for later`} tone="orange" />
      <Metric icon={<CheckCircle2 />} label="Completed" value={metrics.completed} change="All time" tone="green" />
      <Metric icon={<Activity />} label="Completion rate" value={`${metrics.completionRate}%`} change="All time" tone="purple" /></section>
      <section className="metrics"><Metric icon={<Clock3/>} label="Average actual wait" value={metrics.averageWaitMinutes==null?'—':`${metrics.averageWaitMinutes} min`} change={`${metrics.waitSampleSize} same-day bookings · all time`} tone="blue"/><Metric icon={<CalendarDays/>} label="Booked today" value={metrics.todayIssued} change={metrics.date} tone="purple"/><Metric icon={<CheckCircle2/>} label="Served today" value={metrics.todayCompleted} change={metrics.date} tone="green"/><Metric icon={<X/>} label="Skipped / cancelled" value={`${metrics.skipped} / ${metrics.cancelled}`} change="All time" tone="orange"/></section>
      <div className="staff-grid"><section className="card feedback-card"><h2>Citizen satisfaction</h2><div className="satisfaction-score">{metrics.satisfaction.average===null?'—':`${metrics.satisfaction.average} / 5`}</div><p>{metrics.satisfaction.responses} voluntary ratings · all time · not a representative survey</p>{metrics.satisfaction.distribution.map(d=><div className="demand-row" key={d.rating}><span>{d.rating} / 5</span><div className="demand-track" aria-hidden="true"><div style={{width:`${100*d.count/Math.max(1,metrics.satisfaction.responses)}%`}}/></div><strong>{d.count}</strong></div>)}</section><section className="card"><h2>Last 7 days</h2><p>Daily throughput · office-local dates</p><div className="table-scroll"><table><thead><tr><th scope="col">Date</th><th scope="col">Booked</th><th scope="col">Completed</th></tr></thead><tbody>{metrics.daily.map(d=><tr key={d.date}><td>{d.date}</td><td>{d.booked}</td><td>{d.completed}</td></tr>)}</tbody></table></div></section></div>
      <div className="staff-grid"><section className="card"><div className="card-heading"><div><h2>Hourly booking demand</h2><p>{metrics.date} · {metrics.timezone}</p></div></div><div className="demand-chart">{metrics.hourly.map(h=><div className="demand-row" key={h.hour}><span>{String(h.hour).padStart(2,'0')}:00</span><div className="demand-track"><div style={{width:`${h.booked/Math.max(1,...metrics.hourly.map(x=>x.booked))*100}%`}}/></div><strong>{h.booked}</strong></div>)}</div></section><section className="card"><h2>Completed by counter</h2><p>All-time service completions</p><div className="table-scroll"><table><thead><tr><th>Counter</th><th>Served</th></tr></thead><tbody>{metrics.counterPerformance.map(c=><tr key={c.name}><td>{c.name}</td><td>{c.completed}</td></tr>)}</tbody></table></div></section></div></>
    : <section className="card"><p>Loading verified metrics…</p></section>}
    {error && <section className="card"><p role="alert">{error}</p></section>}
  </div>
}

function Management({view, session, setSession}: AdminSessionProps & {view: 'offices' | 'access' | 'audit'}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [data, setData] = useState<ManagementData | null>(null)
  const [audit, setAudit] = useState<AuditEntry[] | null>(null)
  const [jobs,setJobs]=useState<NotificationJob[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [revision, setRevision] = useState(0)
  const [editing, setEditing] = useState<ManagementService | null>(null)
  useEffect(() => {
    let alive = true
    if (session) {
      const load = async () => { try {
        if (view === 'audit') {const [result,notifications]=await Promise.all([getAudit(session.accessToken),getNotifications(session.accessToken)]); if(alive){setAudit(result);setJobs(notifications)}}
        else { const result = await getManagement(session.accessToken); if(alive) setData(result) }
      } catch(e) {if(alive) setError(e instanceof Error ? e.message : 'Unable to load records')} }
      void load()
    }
    return () => {alive = false}
  }, [session, view, revision])
  const login = async () => {
    setBusy(true);setError('')
    try { const next = await loginStaff(email.trim(), password); if (next.user.role !== 'ADMIN') throw new Error('Administrator access is required.'); setSession(next);setPassword('') }
    catch(e) {setError(e instanceof Error ? e.message : 'Sign in failed')} finally {setBusy(false)}
  }
  const mutate = async (operation: string, payload: object) => {
    if (!session || busy) return
    setBusy(true);setError('');setMessage('')
    try {await changeManagement(session.accessToken, operation, payload);setEditing(null);setMessage('Changes saved.');setRevision(r => r + 1)}
    catch(e) {setError(e instanceof Error ? e.message : 'Unable to save changes')} finally {setBusy(false)}
  }
  const submit = (e: React.FormEvent<HTMLFormElement>, operation: string, transform: (f: FormData) => object) => { e.preventDefault(); const form = e.currentTarget; const payload = transform(new FormData(form)); if (operation === 'staff') { const field = form.elements.namedItem('password'); if (field instanceof HTMLInputElement) field.value = '' } void mutate(operation, payload) }
  const counterOptions = data?.counters.filter(c => c.status !== 'INACTIVE') ?? []
  const counterName = (id: string | null) => data?.counters.find(c => c.id === id)?.name || 'Unassigned'
  return <div className="content"><PageTitle eyebrow="Administration · office scoped" title={viewLabels[view]}>{session && <button className="secondary-btn" onClick={() => {setSession(null);setData(null);setAudit(null);setError('');setMessage('');setEditing(null)}}>Sign out</button>}</PageTitle>
    {error && <p className="form-error" role="alert">{error}</p>}{message && <p role="status" className="success-panel">{message}</p>}
    {!session ? <section className="card form-card"><h2>Administrator sign-in</h2><p>Management is restricted to authorized administrators.</p><form onSubmit={e=>{e.preventDefault();void login()}}><label>Email<input type="email" required autoComplete="username" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input type="password" required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="primary-btn dashboard-login" disabled={busy}>Sign in</button></form></section> : <>
    <div className="management-toolbar"><span>Signed in as {session.user.name}</span><button className="secondary-btn" disabled={busy} onClick={()=>{setError('');setRevision(r=>r+1)}}>Refresh records</button></div>
    {view === 'audit' ? <><section className="card table-card"><div className="card-heading"><div><h2>Recent activity</h2><p>Latest 100 office audit and token lifecycle events</p></div></div>{audit === null ? <p>Loading records…</p> : <div className="table-scroll"><table><thead><tr><th>Time</th><th>Action</th><th>Actor</th><th>Entity</th></tr></thead><tbody>{audit.map(a=><tr key={a.id}><td>{new Date(a.createdAt).toLocaleString()}</td><td>{a.action.replace(/_/g,' ')}</td><td>{a.actor?.name || 'Citizen / system'}</td><td>{a.entityType}</td></tr>)}{!audit.length && <tr><td colSpan={4}>No recorded events yet.</td></tr>}</tbody></table></div>}</section><section className="card table-card"><div className="card-heading"><div><h2>Notification activity</h2><p>Provider acceptance, not confirmed recipient delivery. No contact details shown.</p></div></div><div className="table-scroll"><table><thead><tr><th>Event</th><th>Channel</th><th>Status</th><th>Attempts</th><th>Detail</th></tr></thead><tbody>{jobs.map(j=><tr key={j.id}><td>{j.eventType.replace(/_/g,' ')}</td><td>{j.channel}</td><td>{j.status==='SENT'?'Accepted by provider':j.status}</td><td>{j.attemptCount}</td><td>{j.lastError||'—'}</td></tr>)}{!jobs.length&&<tr><td colSpan={5}>No notification jobs.</td></tr>}</tbody></table></div></section></> : !data ? <section className="card"><p>Loading office records…</p></section> : view === 'offices' ? <>
    <section className="card management-card"><h2>{data.office?.name || 'Assigned office'}</h2><p>{data.office?.address} · {data.office?.timezone}</p><h3>Departments and services</h3>{data.departments.map(d=><div className="management-department" key={d.id}><strong>{d.name} · {d.active?'Active':'Inactive'}</strong><form key={`${d.id}-${d.name}-${d.active}`} className="exception-form" onSubmit={e=>submit(e,'department-update',f=>({id:d.id,name:f.get('name'),active:f.get('active')==='true'}))}><label>Department name<input name="name" required minLength={2} maxLength={100} defaultValue={d.name}/></label><label>Status<select name="active" defaultValue={String(d.active)}><option value="true">Active</option><option value="false">Inactive</option></select></label><button className="secondary-btn" disabled={busy}>Save department</button></form><div className="table-scroll"><table><thead><tr><th>Service</th><th>Average duration</th><th>Daily limit</th><th>Status</th><th>Action</th></tr></thead><tbody>{d.services.map(s=><tr key={s.id}><td>{s.name}</td><td>{s.averageDurationMinutes} min</td><td>{s.dailyTokenLimit}</td><td>{s.active?'Active':'Inactive'}</td><td><button className="text-btn" disabled={busy} onClick={()=>setEditing(s)}>Edit</button></td></tr>)}{!d.services.length && <tr><td colSpan={5}>No services yet.</td></tr>}</tbody></table></div></div>)}</section>
    {editing && <section className="card form-card management-card"><h2>Edit service</h2><form key={editing.id} onSubmit={e=>submit(e,'service-update',f=>({id:editing.id,name:f.get('name'),averageDurationMinutes:Number(f.get('duration')),dailyTokenLimit:Number(f.get('limit')),active:f.get('active')==='true'}))}><label>Name<input name="name" required defaultValue={editing.name}/></label><label>Average duration (minutes)<input name="duration" type="number" min={1} max={480} required defaultValue={editing.averageDurationMinutes}/></label><label>Daily limit<input name="limit" type="number" min={1} max={10000} required defaultValue={editing.dailyTokenLimit}/></label><label>Status<select name="active" defaultValue={String(editing.active)}><option value="true">Active</option><option value="false">Inactive</option></select></label><button className="primary-btn dashboard-login" disabled={busy}>Save changes</button> <button type="button" className="secondary-btn" onClick={()=>setEditing(null)}>Cancel</button></form></section>}
    <section className="card form-card management-card"><h2>Service booking hours</h2><p>Office-local time. With no configured days, booking is unrestricted; once any day is configured, unlisted days are closed. Same-day hours only.</p>{data.departments.flatMap(d=>d.services.map(s=><div key={s.id}><strong>{s.name}</strong>{s.schedules?.length?s.schedules.map(h=><div className="card-heading" key={h.id}><span>{['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][h.weekday]} · {h.opensAt}–{h.closesAt}</span><button className="text-btn" disabled={busy} onClick={()=>{if(window.confirm('Remove this schedule? Removing the last day restores unrestricted booking.'))void mutate('schedule-remove',{serviceId:s.id,weekday:h.weekday})}}>Remove</button></div>):<p>No restricted hours.</p>}</div>))}<form onSubmit={e=>submit(e,'schedule',f=>({serviceId:f.get('serviceId'),weekday:Number(f.get('weekday')),opensAt:f.get('opensAt'),closesAt:f.get('closesAt')}))}><label>Service<select name="serviceId" required defaultValue=""><option value="">Choose a service</option>{data.departments.flatMap(d=>d.services.map(s=><option key={s.id} value={s.id}>{d.name} / {s.name}</option>))}</select></label><label>Day<select name="weekday">{['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((d,i)=><option key={d} value={i}>{d}</option>)}</select></label><label>Opening time<input name="opensAt" type="time" required defaultValue="09:00"/></label><label>Closing time<input name="closesAt" type="time" required defaultValue="17:00"/></label><button className="primary-btn" disabled={busy}>Save booking hours</button></form></section>
    <div className="grid-main"><section className="card form-card"><h2>Add department</h2><form onSubmit={e=>submit(e,'department',f=>({name:f.get('name')}))}><label>Department name<input name="name" minLength={2} maxLength={100} required/></label><button className="primary-btn dashboard-login" disabled={busy}>Create department</button></form></section><section className="card form-card"><h2>Add service</h2><form onSubmit={e=>submit(e,'service',f=>({name:f.get('name'),departmentId:f.get('departmentId'),averageDurationMinutes:Number(f.get('duration')),dailyTokenLimit:Number(f.get('limit'))}))}><label>Department<select name="departmentId" required defaultValue=""><option value="">Select department</option>{data.departments.map(d=><option value={d.id} key={d.id}>{d.name}</option>)}</select></label><label>Service name<input name="name" required minLength={2} maxLength={100}/></label><label>Average duration (minutes)<input name="duration" type="number" min={1} max={480} defaultValue={15} required/></label><label>Daily limit<input name="limit" type="number" min={1} max={10000} defaultValue={80} required/></label><button className="primary-btn dashboard-login" disabled={busy || !data.departments.length}>Create service</button></form></section></div>
    <section className="card form-card management-card"><h2>Service counters</h2><div className="table-scroll"><table><thead><tr><th>Counter</th><th>Status</th><th>Manage</th></tr></thead><tbody>{data.counters.map(c=><tr key={c.id}><td>{c.name}</td><td>{c.status}</td><td><form key={`${c.id}-${c.name}-${c.status}`} className="inline-form" onSubmit={e=>submit(e,'counter-update',f=>({id:c.id,name:f.get('name'),status:f.get('status')}))}><input aria-label={`Name of ${c.name}`} name="name" required minLength={2} maxLength={100} defaultValue={c.name}/><select aria-label={`Status of ${c.name}`} name="status" defaultValue={c.status}><option>ACTIVE</option><option>PAUSED</option><option>INACTIVE</option></select><button className="secondary-btn" disabled={busy}>Save</button></form></td></tr>)}</tbody></table></div><form onSubmit={e=>submit(e,'counter',f=>({name:f.get('name')}))}><label>New counter name<input name="name" required minLength={2} maxLength={100}/></label><button className="primary-btn dashboard-login" disabled={busy}>Create counter</button></form></section>
    </> : <><section className="card management-card"><h2>Staff accounts</h2><p>Assign an available counter by name. An account with no counter cannot call tokens.</p><div className="table-scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Current counter</th><th>Assign counter</th><th>Account status</th></tr></thead><tbody>{data.staff.map(u=><tr key={u.id}><td>{u.name}{!u.active?' (inactive)':''}</td><td>{u.email}</td><td>{counterName(u.counterId)}</td><td><form key={`${u.id}-${u.counterId}`} className="inline-form" onSubmit={e=>submit(e,'assign',f=>({id:u.id,counterId:f.get('counterId')||null}))}><select aria-label={`Counter for ${u.name}`} name="counterId" defaultValue={u.counterId||''}><option value="">Unassigned</option>{counterOptions.filter(c=>!data.staff.some(other=>other.id!==u.id&&other.active&&other.counterId===c.id)).map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select><button className="secondary-btn" disabled={busy||!u.active}>Assign</button></form></td><td><button className="secondary-btn" disabled={busy} onClick={()=>{if(window.confirm(u.active?'Deactivate this staff account and release its counter?':'Reactivate this account?'))void mutate('staff-status',{id:u.id,active:!u.active})}}>{u.active?'Deactivate':'Reactivate'}</button></td></tr>)}{!data.staff.length&&<tr><td colSpan={5}>No staff accounts.</td></tr>}</tbody></table></div></section><section className="card form-card management-card"><h2>Create staff account</h2><form onSubmit={e=>submit(e,'staff',f=>({name:f.get('name'),email:f.get('email'),password:f.get('password'),counterId:f.get('counterId')||null}))}><label>Full name<input name="name" minLength={2} maxLength={100} required/></label><label>Email<input name="email" type="email" required/></label><label>Initial password (16+ characters)<input name="password" type="password" autoComplete="new-password" minLength={16} maxLength={72} required/></label><label>Assigned counter<select name="counterId" defaultValue=""><option value="">Unassigned</option>{counterOptions.filter(c=>!data.staff.some(u=>u.active&&u.counterId===c.id)).map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label><button className="primary-btn dashboard-login" disabled={busy}>Create staff account</button></form></section></>}
    </>}
  </div>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)

