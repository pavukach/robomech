import type { Loadout } from "../content/loadout";
import { BAKE_HASH } from "../content/world";
import type { Channel } from "./channel";
import type { ClientMsg, HostMsg, MatchInit, PlayerInfo, Resume, RoomState, ScoreEntry, Snapshot } from "./protocol";

type Listener<T> = (v: T) => void;

/**
 * Client side of a room connection (used by remote players and by the host's own player). It also keeps what a new
 * host needs to carry the match on if the host leaves (docs/netcode.md#host-handoff): roster, scores, destroyed pieces
 * and the latest snapshot. The link can be swapped for one to the new host without the game scene noticing.
 */
export class RoomClient {
  you = -1;
  room: RoomState | null = null;
  lastInit: MatchInit | null = null;
  chatLog: { from: string; text: string }[] = [];
  closeReason = "";

  /** the running match, for a handoff */
  players: PlayerInfo[] = [];
  scores: ScoreEntry[] = [];
  destroyed = new Set<number>();
  lastSnap: Snapshot | null = null;
  /** performance.now() when `lastSnap` arrived */
  lastSnapAt = 0;
  ended = false;

  onRoom: Listener<RoomState> | null = null;
  onChat: Listener<{ from: string; text: string }> | null = null;
  onStart: Listener<MatchInit> | null = null;
  onGame: ((msg: HostMsg, rel: boolean) => void) | null = null;
  /** the host is gone: find the next one; resolves false when there is none (then the room is closed) */
  onLost: (() => Promise<boolean>) | null = null;
  /** a handoff began (true) or finished (false) */
  onHandoff: Listener<boolean> | null = null;
  /** game messages that arrived after `start` but before a scene took them */
  early: [HostMsg, boolean][] = [];
  private closeListeners: Listener<string>[] = [];
  private leaving = false;

  constructor(
    public ch: Channel,
    public isHost: boolean,
  ) {
    this.bind(ch);
  }

  private bind(ch: Channel) {
    ch.setHandler((msg: HostMsg, rel: boolean) => {
      if (ch === this.ch) this.handle(msg, rel);
    });
    ch.onClose(() => {
      if (ch === this.ch) void this.lost();
    });
  }

  /** the link closed: hand off to a new host if a match is on and we were not leaving, else report it closed */
  private async lost() {
    const canHandoff = !this.leaving && !this.isHost && !this.closeReason && !!this.lastSnap && !!this.onLost;
    if (canHandoff) {
      this.onHandoff?.(true);
      if (await this.onLost!()) return;
    }
    const r = this.closeReason || (this.isHost ? "Room closed" : "Disconnected from host");
    for (const l of this.closeListeners) l(r);
  }

  /** after a handoff: talk to the new host over `ch` (an in-memory one if we are it), and say who we were */
  rebind(ch: Channel, isHost: boolean, name: string, loadout: Loadout) {
    this.ch = ch;
    this.isHost = isHost;
    this.bind(ch);
    const s = this.lastSnap;
    const resume: Resume = { id: this.you, seq: s?.a ?? -1, me: s?.me };
    this.send({ t: "join", name, loadout, bake: BAKE_HASH, resume });
    this.onHandoff?.(false);
  }

  addCloseListener(l: Listener<string>): () => void {
    this.closeListeners.push(l);
    return () => (this.closeListeners = this.closeListeners.filter((x) => x !== l));
  }

  send(msg: ClientMsg) {
    this.ch.sendRel(msg);
  }

  sendInputs(msg: ClientMsg) {
    this.ch.sendUnrel(msg);
  }

  join(name: string, loadout: Loadout) {
    this.send({ t: "join", name, loadout, bake: BAKE_HASH });
  }

  private handle(msg: HostMsg, rel: boolean) {
    if (!msg || typeof msg !== "object") return;
    switch (msg.t) {
      case "welcome":
        this.you = msg.you;
        return;
      case "reject":
        this.closeReason = msg.reason;
        return;
      case "room":
        this.room = msg.room;
        if (msg.room.phase === "lobby") this.lastSnap = null;
        this.onRoom?.(msg.room);
        return;
      case "chat":
        this.chatLog.push({ from: msg.from, text: msg.text });
        if (this.chatLog.length > 100) this.chatLog.shift();
        this.onChat?.(msg);
        return;
      case "start":
        this.lastInit = msg.init;
        this.early = [];
        this.players = msg.init.players;
        this.scores = msg.init.scores;
        this.destroyed = new Set(msg.init.destroyed);
        this.lastSnap = null;
        this.ended = false;
        this.onStart?.(msg.init);
        return;
    }
    this.track(msg);
    if (this.onGame) this.onGame(msg, rel);
    // the game scene is still loading its map: keep what arrives meanwhile (piece breaks, kills) for it to replay
    else if (this.lastInit && this.early.length < 4000) this.early.push([msg, rel]);
  }

  /** keep the match state a handoff would need */
  private track(msg: HostMsg) {
    switch (msg.t) {
      case "s":
        if (!this.lastSnap || msg.k > this.lastSnap.k) {
          this.lastSnap = msg;
          this.lastSnapAt = performance.now();
        }
        break;
      case "roster":
        this.players = msg.players;
        this.scores = msg.scores;
        break;
      case "kill":
        this.scores = msg.scores;
        break;
      case "destroy":
        for (const id of msg.ids) this.destroyed.add(id);
        break;
      case "end":
        this.scores = msg.scores;
        this.ended = true;
        break;
    }
  }

  leave() {
    this.leaving = true;
    this.send({ t: "leave" });
    this.ch.close();
  }
}
