import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PlayballApi } from './api.js';
import { createFixtureApi } from './fixtures.js';
import { stateFromError } from './errors.js';
import { Home } from './screens/Home.js';
import { Create } from './screens/Create.js';
import { Career } from './screens/Career.js';
import { Decision } from './screens/Decision.js';
import { Backup } from './screens/Backup.js';
import { createBackupIntents } from './backup-model.js';
import { ClubNew, ClubView } from './screens/Club.js';
import { CREATION_STEPS, emptyDraft, firstInvalidStep, toCreationRequest, validateStep } from './creation.js';
import type { CreationDraft, CreationStep, FieldErrors } from './creation.js';
import type { CareerView, ClubScreen, ClubScreenId, DecisionView, HomeData, PlayScreenId, ProgressMode } from './model.js';
import { isPlayScreen } from './screen-states.js';
import { Settings } from './screens/Settings.js';
import type { ScreenState } from './screen-states.js';

const CLUB_SCREENS = new Set<string>(['S13', 'S14', 'S15', 'S16', 'S17', 'S18', 'S19']);
type Route =
  | { name: 'home' }
  | { name: 'create' }
  | { name: 'career'; saveId: string }
  | { name: 'play'; saveId: string; screenId: PlayScreenId }
  | { name: 'club-new' }
  | { name: 'club'; saveId: string; screenId: ClubScreenId };

function decodeSaveId(encoded: string): string | null {
  try { return decodeURIComponent(encoded); }
  catch { return null; }
}

export function parseRoute(hash: string): Route {
  const club = /^#\/club\/([^/]+)(?:\/(S1[3-9]))?$/.exec(hash);
  if (club) {
    const id = decodeSaveId(club[1]!);
    if (!id) return { name: 'home' };
    if (id === 'new') return { name: 'club-new' };
    const screenId = club[2] && CLUB_SCREENS.has(club[2]) ? club[2] as ClubScreenId : 'S13';
    return { name: 'club', saveId: id, screenId };
  }
  const play = /^#\/play\/([^/]+)\/(S\d{2})$/.exec(hash);
  if (play && isPlayScreen(play[2]!)) {
    const id = decodeSaveId(play[1]!);
    return id ? { name: 'play', saveId: id, screenId: play[2] } : { name: 'home' };
  }
  const m = /^#\/?([a-z]*)\/?(.*)$/.exec(hash);
  const name = m?.[1], encoded = m?.[2];
  if (name === 'create') return { name: 'create' };
  const id = name === 'career' && encoded ? decodeSaveId(encoded) : null;
  return id ? { name: 'career', saveId: id } : { name: 'home' };
}
const go = (path: string) => { location.hash = path; };
const readLocation = () => ({ route: parseRoute(location.hash), hash: location.hash });
const routeSaveId = (route: Route) => 'saveId' in route ? route.saveId : undefined;
const openPlay = (saveId: string, screenId: PlayScreenId) => go(`#/play/${encodeURIComponent(saveId)}/${screenId}`);
const screenFromAction = (actionId: string): PlayScreenId | null => {
  const m = /^open:(S\d{2})$/.exec(actionId);
  return m && isPlayScreen(m[1]!) ? m[1] : null;
};
const newId = () => crypto.randomUUID();

/** A retry after a lost response must reuse the id of the same intent; the id is dropped once the call succeeds. */
function useIntentIds() {
  const ids = useRef(new Map<string, string>());
  return {
    of: (key: string) => { let id = ids.current.get(key); if (!id) { id = newId(); ids.current.set(key, id); } return id; },
    peek: (key: string) => ids.current.get(key),
    done: (key: string, expected?: string) => { if (expected === undefined || ids.current.get(key) === expected) ids.current.delete(key); },
  };
}

/** Hash-routed shell over `PlayballApi`. Failed calls map to error/conflict; conflict offers reload. */
export function App({ api: injected, logo, accountToolbar = false }: { api?: PlayballApi; logo?: string; accountToolbar?: boolean }) {
  const api = useMemo(() => injected ?? createFixtureApi(), [injected]);
  const [{ route, hash }, setRoute] = useState(readLocation);
  const routeGeneration = useRef(0);
  const readGeneration = useRef(0);
  const pendingSaves = useRef(new Set<string>());
  const [pendingSaveIds, setPendingSaveIds] = useState<ReadonlySet<string>>(() => new Set());
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => { routeGeneration.current++; setRoute(readLocation()); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  const [state, setState] = useState<ScreenState>('loading');
  const [home, setHome] = useState<HomeData | null>(null), [showSaves, setShowSaves] = useState(false);
  const [career, setCareer] = useState<CareerView | null>(null), [mode, setMode] = useState<ProgressMode>('NEXT_MAJOR_EVENT');
  const [decision, setDecision] = useState<DecisionView | null>(null), [selected, setSelected] = useState<string | null>(null);
  const [clubView, setClubView] = useState<{ saveId: string; screenId: ClubScreenId; view: ClubScreen } | null>(null);
  const [draft, setDraft] = useState<CreationDraft>(emptyDraft), [step, setStep] = useState<CreationStep>('NAME'), [errors, setErrors] = useState<FieldErrors>({});
  const creationId = useRef(newId());
  const intents = useIntentIds();
  // S20 retries outlive route instances but not the authenticated API/session.
  const backupIntents = useMemo(() => createBackupIntents(), [api]);
  const reload = () => { routeGeneration.current++; setTick(t => t + 1); };

  // An action can finish after the user leaves its view. Its result belongs
  // to the route instance which initiated it, not whatever is on screen now.
  const run = async (work: (ownsView: () => boolean) => Promise<void>) => {
    const generation = routeGeneration.current;
    const ownsView = () => generation === routeGeneration.current && location.hash === hash;
    if (!ownsView()) return;
    setState('saving');
    try { await work(ownsView); if (ownsView()) setState('ready'); }
    catch (err) { if (ownsView()) setState(stateFromError(err)); }
  };
  const loadRoute = useCallback(async (target: Route, ownsRead: () => boolean) => {
    try {
      if (target.name === 'home') {
        const data = await api.home();
        if (ownsRead()) { setHome(data); setState('ready'); }
      } else if (target.name === 'career') {
        const view = await api.career(target.saveId);
        if (ownsRead()) { setCareer(view); setMode(view.progress.mode); setState('ready'); }
      } else if (target.name === 'play') {
        if (target.screenId === 'S21' || (target.screenId === 'S20' && api.privateFiles)) { if (ownsRead()) setState('ready'); return; }
        const view = await api.decision(target.saveId, target.screenId);
        if (ownsRead()) { setDecision(view); setState(view.options.length ? 'ready' : 'empty'); }
      } else if (target.name === 'club') {
        const view = await api.club(target.saveId, target.screenId);
        if (ownsRead()) { setClubView({ saveId: target.saveId, screenId: target.screenId, view }); setState(view.lines.length ? 'ready' : 'empty'); }
      } else if (ownsRead()) setState('ready');
    } catch (err) {
      if (ownsRead()) setState(stateFromError(err));
    }
  }, [api]);
  useEffect(() => {
    let alive = true;
    const generation = ++readGeneration.current;
    setState('loading');
    setSelected(null);
    void loadRoute(route, () => alive && generation === readGeneration.current);
    return () => { alive = false; };
  }, [route, loadRoute, tick]);

  // A returned save can have an older view while its original command is
  // pending. Keep only that save busy, then re-read the currently visible
  // same-save route; never navigate using the retired command's response.
  const runSave = async (saveId: string, work: (ownsView: () => boolean) => Promise<boolean>) => {
    if (pendingSaves.current.has(saveId)) return;
    pendingSaves.current.add(saveId);
    setPendingSaveIds(new Set(pendingSaves.current));
    try {
      await run(async ownsView => {
        try {
          if (await work(ownsView)) return;
        } catch (err) {
          if (ownsView()) throw err;
          // An obsolete rejection may be a lost acknowledgement; re-read
          // the currently visible instance only if it is for this save.
        }
        const active = readLocation();
        if (routeSaveId(active.route) !== saveId) return;
        const generation = routeGeneration.current, read = ++readGeneration.current;
        setSelected(null);
        await loadRoute(active.route, () => generation === routeGeneration.current &&
          read === readGeneration.current && location.hash === active.hash);
      });
    } finally {
      pendingSaves.current.delete(saveId);
      setPendingSaveIds(new Set(pendingSaves.current));
    }
  };
  const saveState = (saveId: string): ScreenState => pendingSaveIds.has(saveId) ? 'saving' : state;

  if (route.name === 'create') {
    const toStep = (next: CreationStep) => {
      const blocking = CREATION_STEPS.indexOf(next) > CREATION_STEPS.indexOf(step) ? validateStep(draft, step) : {};
      setErrors(blocking);
      if (Object.keys(blocking).length === 0) setStep(next);
    };
    const submit = () => {
      const bad = firstInvalidStep(draft);
      if (bad) { setStep(bad); setErrors(validateStep(draft, bad)); return; }
      const request = toCreationRequest(draft, creationId.current)!;
      void run(async ownsView => {
        const { saveId } = await api.create(request);
        if (creationId.current === request.commandId) creationId.current = newId();
        if (ownsView()) go(`#/career/${encodeURIComponent(saveId)}`);
      });
    };
    return <Create draft={draft} step={step} state={state === 'loading' ? 'ready' : state} errors={errors} onDraft={d => { setDraft(d); setErrors({}); }} onStep={toStep} onSubmit={submit} onCancel={() => go('#/')} />;
  }
  if (route.name === 'play') {
    const saveId = route.saveId, screenId = route.screenId;
    // Settings are account-level, not a decision for the resumed save.
    // The preferences/account deletion flows are not implemented yet.
    if (screenId === 'S21') return <Settings accountToolbar={accountToolbar} onBack={() => go('#/')} />;
    if (screenId === 'S20' && api.privateFiles) return <Backup key={saveId} saveId={saveId} routeHash={hash} files={api.privateFiles} intents={backupIntents} blocked={pendingSaveIds.has(saveId)}
      onBack={mode => go(mode === 'CLUB' ? `#/club/${encodeURIComponent(saveId)}/S13` : mode === 'CAREER' ? `#/career/${encodeURIComponent(saveId)}` : '#/')}
      onOpen={save => go(save.mode === 'CLUB' ? `#/club/${encodeURIComponent(save.saveId)}/S13` : `#/career/${encodeURIComponent(save.saveId)}`)} />;
    const currentDecision = decision?.saveId === saveId && decision.screenId === screenId ? decision : null;
    return <Decision view={currentDecision} screenId={screenId} state={saveState(saveId)} selectedId={selected} onReload={reload}
      onSelect={setSelected} onBack={() => go(`#/career/${encodeURIComponent(saveId)}`)}
      onConfirm={() => {
        if (!currentDecision || !selected) return;
        void runSave(saveId, async ownsView => {
          const key = `choose|${saveId}|${screenId}|${selected}`;
          const { next } = await api.choose(saveId, screenId, selected, intents.of(key));
          intents.done(key);
          if (!ownsView()) return false;
          if (next.kind === 'home') go('#/');
          else if (next.kind === 'screen') openPlay(saveId, next.screenId);
          else go(`#/career/${encodeURIComponent(saveId)}`);
          return true;
        });
      }} />;
  }
  const openSave = (id: string) => {
    const mode = home?.saves.find(save => save.saveId === id)?.mode;
    go(mode === 'CLUB' ? `#/club/${encodeURIComponent(id)}/S13` : `#/career/${encodeURIComponent(id)}`);
  };
  if (route.name === 'club-new') {
    return <ClubNew state={state === 'loading' ? 'ready' : state} onBack={() => go('#/')} onPick={clubId => {
      const commandId = creationId.current;
      void run(async ownsView => {
        const { saveId } = await api.createClub({ commandId, clubId });
        if (creationId.current === commandId) creationId.current = newId();
        if (ownsView()) go(`#/club/${encodeURIComponent(saveId)}/S13`);
      });
    }} />;
  }
  if (route.name === 'club') {
    const saveId = route.saveId, screenId = route.screenId;
    const currentClub = clubView?.saveId === saveId && clubView.screenId === screenId ? clubView.view : null;
    return <ClubView view={currentClub} state={saveState(saveId)} onBack={() => go('#/')} onReload={reload}
      {...(api.privateFiles && currentClub ? { onSave: () => openPlay(saveId, 'S20') } : {})}
      onOpen={next => go(`#/club/${encodeURIComponent(saveId)}/${next}`)}
      onCommand={(type, payload) => {
        if (!currentClub) return;
        void runSave(saveId, async ownsView => {
          const key = JSON.stringify(['club', saveId, type, payload]);
          const view = await api.clubCommand(saveId, intents.of(key), type, payload, screenId);
          // The adapter returns the requested screen after the command, so there
          // is only one readback and a failure keeps the same intent ID.
          intents.done(key);
          if (!ownsView()) return false;
          setClubView({ saveId, screenId, view });
          return true;
        });
      }} />;
  }
  if (route.name === 'career') {
    const saveId = route.saveId;
    const currentCareer = career?.saveId === saveId ? career : null;
    return <Career view={currentCareer} state={saveState(saveId)} mode={mode} onMode={setMode} onBack={() => go('#/')} onReload={reload}
      onAction={(actionId, m) => {
        if (!currentCareer) return;
        const screen = screenFromAction(actionId);
        if (screen) { openPlay(saveId, screen); return; }
        const key = `act|${saveId}|${actionId}|${m}`;
        void runSave(saveId, async ownsView => {
          const view = await api.act(saveId, actionId, m, intents.of(key));
          intents.done(key);
          if (!ownsView()) return false;
          setCareer(view);
          return true;
        });
      }} />;
  }
  return <Home {...(logo ? { logo } : {})} data={home} state={state} showSaves={showSaves} onToggleSaves={() => setShowSaves(v => !v)} onReload={reload}
    onResume={openSave} onSelect={openSave}
    onNew={m => { creationId.current = newId(); if (m === 'CAREER') { setDraft(emptyDraft()); setStep('NAME'); setErrors({}); go('#/create'); } else go('#/club/new'); }}
    {...(home?.resume ? { onSettings: () => openPlay(home.resume!.saveId, 'S21') } : {})} />;
}
