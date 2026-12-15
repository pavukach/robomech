import type { Loadout } from "../content/loadout";
import { BAKE_HASH } from "../content/world";
import type { Channel } from "./channel";
import type { ClientMsg, HostMsg, MatchInit, RoomState } from "./protocol";

type Listener<T> = (v: T) => void;

/** Client side of a room connection (used by remote players and by the host's own player). */
export class RoomClient {
  you = -1;
  room: RoomState | null = null;
  lastInit: MatchInit | null = null;
  chatLog: { from: string; text: string }[] = [];
  closeReason = "";

  onRoom: Listener<RoomState> | null = null;
  onChat: Listener<{ from: string; text: string }> | null = null;
  onStart: Listener<MatchInit> | null = null;
  onGame: ((msg: HostMsg, rel: boolean) => void) | null = null;
  /** game messages that arrived after `start` but before a scene took them */
  early: [HostMsg, boolean][] = [];
  private closeListeners: Listener<string>[] = [];

  constructor(
    public ch: Channel,
    public isHost: boolean,
  ) {
    ch.setHandler((msg: HostMsg, rel: boolean) => this.handle(msg, rel));
    ch.onClose(() => {
      const r = this.closeReason || (isHost ? "Room closed" : "Disconnected from host");
      for (const l of this.closeListeners) l(r);
    });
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
        this.onStart?.(msg.init);
        return;
      default:
        if (this.onGame) this.onGame(msg, rel);
        // the game scene is still loading its map: keep what arrives meanwhile (piece breaks, kills) for it to replay
        else if (this.lastInit && this.early.length < 4000) this.early.push([msg, rel]);
    }
  }

  leave() {
    this.send({ t: "leave" });
    this.ch.close();
  }
}
