import { ChevronDown, Copy, Eye, EyeOff, Link2, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { salonPath } from "../auth/auth-navigation";
import { AccessDialog } from "./access-dialog";
import { errorMessage } from "./use-room-directory";

type InviteLinkProps = { roomName?: string; token: string; onRotate: () => Promise<void> };
type Panel = { token: string; mode: "reveal" | "confirm" };
type Notice = { token: string; kind: "info" | "error" | "renewed"; text: string };

export function InviteLink({ token, onRotate, roomName }: InviteLinkProps) {
  const panelId = useId();
  const copy = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const renew = useRef<HTMLButtonElement>(null);
  const actionLock = useRef(false);
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [operation, setOperation] = useState<"copy" | "rotate" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const mode = panel?.token === token ? panel.mode : null;
  const revealing = mode === "reveal";
  const confirming = mode === "confirm";
  const busy = operation !== null;
  const rotating = operation === "rotate";
  const visibleNotice = notice && (notice.kind === "renewed" ? notice.token !== token : notice.token === token)
    ? notice : null;

  useEffect(() => {
    if (!open) return;
    function hidePrivateFields() {
      if (document.hidden) setPanel(null);
    }
    document.addEventListener("visibilitychange", hidePrivateFields);
    return () => document.removeEventListener("visibilitychange", hidePrivateFields);
  }, [open]);

  function inviteUrl() {
    return new URL(salonPath(token), window.location.origin).href;
  }

  function changeMode(next: Panel["mode"]) {
    setPanel(mode === next ? null : { token, mode: next });
    setNotice(null);
  }

  function togglePanel() {
    setOpen(!open);
    setPanel(null);
    setNotice(null);
  }

  async function perform(action: "copy" | "rotate") {
    if (actionLock.current || (action === "rotate" && !confirming)) return;
    actionLock.current = true;
    setOperation(action);
    setNotice(null);
    try {
      if (action === "copy") {
        await navigator.clipboard.writeText(inviteUrl());
        setNotice({ token, kind: "info", text: "Davet bağlantısı kopyalandı." });
      } else {
        await onRotate();
        setPanel(null);
        // Announce success only once the owner has a different token.
        setNotice({ token, kind: "renewed", text: "Davet bağlantısı yenilendi." });
      }
    } catch (reason) {
      if (action === "copy") {
        if (!roomName) setOpen(true);
        setNotice({ token, kind: "info", text: "Kopyalanamadı. Bağlantıyı gösterip elle kopyalayabilirsin." });
      } else {
        setNotice({ token, kind: "error", text: errorMessage(reason, "Davet bağlantısı yenilenemedi. Tekrar dene.") });
      }
    } finally {
      actionLock.current = false;
      setOperation(null);
    }
  }

  const controls = (
    <section className="etut-invite-link" aria-label="Özel oda daveti" onKeyDown={event => {
      if (roomName || event.key !== "Escape" || !open) return;
      togglePanel();
      toggle.current?.focus({ preventScroll: true });
    }}>
      <div className="etut-invite-bar">
        {roomName ? <h3>{roomName}</h3> : <Button ref={toggle} type="button" variant="ghost" aria-expanded={open} aria-controls={panelId} onClick={togglePanel}>
          <Link2 aria-hidden="true" /> Davet bağlantısı <ChevronDown aria-hidden="true" />
        </Button>}
        <Button ref={copy} type="button" variant="outline" disabled={busy} onClick={() => void perform("copy")}>
          <Copy aria-hidden="true" /> Kopyala
        </Button>
      </div>
      <div id={panelId} hidden={!open}>
        <div className="etut-invite-fields">
          <p>Bağlantıyı yalnızca odaya katılmasını istediğin kişilerle paylaş.</p>
          <Button type="button" variant="ghost" disabled={busy} aria-expanded={revealing} onClick={() => changeMode("reveal")}>
            {revealing ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {revealing ? "Bağlantıyı gizle" : "Bağlantıyı göster"}
          </Button>
          <Button ref={renew} variant="ghost" type="button" disabled={busy}
            aria-expanded={confirming} onClick={() => changeMode("confirm")}>
            <RefreshCw aria-hidden="true" /> Bağlantıyı yenile
          </Button>
        </div>
        {revealing && (
          <Input aria-label="Özel oda davet bağlantısı" value={inviteUrl()} readOnly autoComplete="off"
            onFocus={event => event.currentTarget.select()} />
        )}
        {confirming && (
          <div className="etut-invite-confirmation" role="group" aria-label="Davet bağlantısını yenile">
            <p id={panelId + "-message"}>Eski bağlantı geçersiz olacak. Odadaki öğrenciler çalışmaya devam edebilir.</p>
            <div className="etut-invite-actions">
              <Button type="button" disabled={busy} aria-describedby={panelId + "-message"} onClick={() => void perform("rotate")}>
                Yeni bağlantı oluştur
              </Button>
              <Button variant="ghost" type="button" disabled={busy} onClick={() => {
                changeMode("confirm");
                renew.current?.focus({ preventScroll: true });
              }}>Vazgeç</Button>
            </div>
          </div>
        )}
      </div>
      {visibleNotice?.kind === "error" && <p className="etut-invite-error" role="alert">{visibleNotice.text}</p>}
      <p className="etut-invite-status" role="status">
        {rotating && "Davet bağlantısı yenileniyor…"}
        {visibleNotice?.kind !== "error" && visibleNotice?.text}
      </p>
    </section>
  );

  if (!roomName) return controls;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        className="etut-private-invite"
        aria-haspopup="dialog"
        aria-label={`Davet bağlantısı · ${roomName}`}
        onClick={togglePanel}
      >
        <Link2 aria-hidden="true" /> Davet
      </Button>
      {open && (
        <AccessDialog title="Özel oda daveti" busy={rotating} initialFocus={copy} onClose={togglePanel}>
          {controls}
        </AccessDialog>
      )}
    </>
  );
}
