import type {
  CareerView, ChooseReceipt, ClubCreateRequest, ClubScreen, ClubScreenId, CreationReceipt, CreationRequest, DecisionView, FlowView, HomeData, PlayScreenId, ProgressMode, SeasonJobView,
} from './model.js';

/** The boundary M3 will implement over HTTP. Screens depend on this interface only; `fixtureApi` stands in until then.
 * Every mutating call carries a client `commandId`, and a retry with the same id must return the same result. */
export interface PlayballApi {
  home(): Promise<HomeData>;
  career(saveId: string): Promise<CareerView>;
  readonly supportsOfflineChronicle?: boolean;
  exportChronicle?(saveId: string, requestId: string): Promise<{ blob: Blob; fileName: string }>;
  create(request: CreationRequest): Promise<CreationReceipt>;
  act(saveId: string, actionId: string, mode: ProgressMode, commandId: string): Promise<CareerView>;
  decision(saveId: string, screenId: PlayScreenId): Promise<DecisionView>;
  choose(saveId: string, screenId: PlayScreenId, optionId: string, commandId: string): Promise<ChooseReceipt>;
  createClub(request: ClubCreateRequest): Promise<CreationReceipt>;
  club(saveId: string, screenId: ClubScreenId, query?: { playerKey?: string; gameKey?: string }): Promise<ClubScreen>;
  /** Null when the server no longer has a flow step (go back to the career screen). */
  flow(saveId: string): Promise<FlowView | null>;
  /** Replays the server-served command; resolves to the next flow step (null when the server has none). */
  flowCommand(saveId: string, commandId: string, type: string, payload: Record<string, unknown>): Promise<FlowView | null>;
  seasonJobs?: {
    /** Undefined means the server has disabled this endpoint. */
    read(saveId: string, signal?: AbortSignal): Promise<SeasonJobView | null | undefined>;
    start(saveId: string, requestId: string, expectedRevision: string): Promise<SeasonJobView>;
  };
  clubCommand(saveId: string, commandId: string, type: string, payload: Record<string, unknown>): Promise<ClubScreen>;
}
