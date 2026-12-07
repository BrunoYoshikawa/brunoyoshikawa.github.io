import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, collection, onSnapshot, doc, updateDoc, deleteDoc, setDoc, addDoc, writeBatch, query, orderBy, serverTimestamp, arrayUnion, arrayRemove } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app-check.js";
import { firebaseConfig, RECAPTCHA_SITE_KEY } from "./firebase-config.js?v=20261028b";

const app = initializeApp(firebaseConfig);

// App Check: precisa ser iniciado antes de usar o Firestore.
// Para testar localmente (localhost): cadastre um token em Firebase Console >
// App Check > Gerenciar tokens de depuração e, no console do navegador (F12), rode
//   localStorage.setItem("appCheckDebugToken", "<token>")
// Sem isso, o SDK gera um token novo e o mostra no console para ser cadastrado.
// O token NÃO fica no código: quem tem o token passa pelo App Check.
if (RECAPTCHA_SITE_KEY) {
  if (["localhost", "127.0.0.1"].includes(location.hostname)) {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = localStorage.getItem("appCheckDebugToken") || true;
  }
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
    isTokenAutoRefreshEnabled: true,
  });
}
const db = getFirestore(app);
const auth = getAuth(app);

// Respostas do formulário de RSVP do site (home.html)
const RESPOSTAS = "respostas";
const respostasCollection = collection(db, RESPOSTAS);
// Lista de convidados (gestão, só admin)
const CONVIDADOS = "convidados";
// Presentes no cartão: o site cria com status "aguardando"; o verificador
// (verificador/index.js, GitHub Actions) muda para "pago" (Stripe) ou "nao_pago" (prazo)
const PRESENTES = "presentes";
// Mapa de mesas (admin-mesas.html): imagem do layout, posição e grupo de cada mesa.
// Cada convidado guarda a sua mesa no campo "mesa" (ex.: "M6").
const MESAS_DOC = ["config", "mesas"];
// Fotos escolhidas pelos noivos para o álbum (fotos/index.html): { fotos: ["Alan/EB-1.jpg", ...] }
const ALBUM_DOC = ["config", "album"];
// Fotos arquivadas pelos noivos (fotos/index.html): somem da galeria para todos. Leitura pública.
const ARQUIVO_DOC = ["config", "arquivo"];

/**
 * Database Service for RSVP
 */
export const dbService = {
  // Formulário público: cria uma nova resposta. O ID do documento é o e-mail,
  // e as regras só permitem criar (não sobrescrever) -> um RSVP por e-mail.
  // Envio repetido falha com err.code === "permission-denied".
  async submitRSVP({ nome, email, telefone = "", acompanhantes = 0, mensagem = "", lang = "pt" }) {
    const emailId = String(email).trim().toLowerCase();
    const data = {
      nome: String(nome).trim(),
      email: emailId,
      telefone: String(telefone).trim(),
      acompanhantes: Math.max(0, parseInt(acompanhantes, 10) || 0),
      mensagem: String(mensagem).trim(),
      lang,
      timestamp: new Date().toISOString(),
      status: "confirmado",
    };
    await setDoc(doc(db, RESPOSTAS, emailId), data);
    return { success: true, id: emailId };
  },

  // Presentes: registra a intenção de pagamento antes de ir para o Stripe.
  // O id volta para o Stripe como client_reference_id e liga o pagamento a este registro.
  async registerGift({ presente, valorSugerido = 0, nome = "", mensagem = "", linkPagamento, lang = "pt" }) {
    const ref = await addDoc(collection(db, PRESENTES), {
      presente: String(presente).trim(),
      valorSugerido: Number(valorSugerido) || 0,
      nome: String(nome).trim(),
      mensagem: String(mensagem).trim(),
      linkPagamento: String(linkPagamento),
      lang,
      status: "aguardando",
      criadoEm: serverTimestamp(),
    });
    return ref.id;
  },

  // Admin: escuta os presentes em tempo real (mais recentes primeiro)
  subscribeToGifts(callback, onError) {
    const q = query(collection(db, PRESENTES), orderBy("criadoEm", "desc"));
    return onSnapshot(q, (snapshot) => {
      callback(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })));
    }, onError);
  },

  // Admin: escuta as respostas em tempo real (mais recentes primeiro)
  subscribeToResponses(callback, onError) {
    const q = query(respostasCollection, orderBy("timestamp", "desc"));
    return onSnapshot(q, (snapshot) => {
      callback(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })));
    }, onError);
  },

  // Admin: atualiza uma resposta
  async updateResponse(id, updatedData) {
    await updateDoc(doc(db, RESPOSTAS, id), updatedData);
    return { success: true };
  },

  // Admin: remove uma resposta
  async deleteResponse(id) {
    await deleteDoc(doc(db, RESPOSTAS, id));
    return { success: true };
  },

  // Admin: escuta a lista de convidados em tempo real
  subscribeToGuests(callback, onError) {
    return onSnapshot(collection(db, CONVIDADOS), (snapshot) => {
      callback(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })));
    }, onError);
  },

  async addGuest(data) {
    const docRef = await addDoc(collection(db, CONVIDADOS), data);
    return { success: true, id: docRef.id };
  },

  async updateGuest(id, updatedData) {
    await updateDoc(doc(db, CONVIDADOS, id), updatedData);
    return { success: true };
  },

  async deleteGuest(id) {
    await deleteDoc(doc(db, CONVIDADOS, id));
    return { success: true };
  },

  // Admin: importa convidados em lote ({ id, ...dados }). Mesmo id = atualiza (merge),
  // então importar o mesmo CSV duas vezes não duplica e campos fora do CSV são mantidos.
  // Admin: escuta a configuração do mapa de mesas (null se ainda não existe)
  subscribeToSeating(callback, onError) {
    return onSnapshot(doc(db, ...MESAS_DOC), (snap) => callback(snap.exists() ? snap.data() : null), onError);
  },

  // Admin: salva campos da configuração do mapa (merge: só o que for enviado muda)
  async saveSeating(data) {
    await setDoc(doc(db, ...MESAS_DOC), { ...data, atualizadoEm: serverTimestamp() }, { merge: true });
    return { success: true };
  },

  // Admin: escuta as fotos escolhidas para o álbum ([] se ainda não existe)
  subscribeToAlbum(callback, onError) {
    return onSnapshot(doc(db, ...ALBUM_DOC), (snap) => callback(snap.data()?.fotos || []), onError);
  },

  // Admin: inclui/tira uma foto do álbum (arrayUnion/arrayRemove: os dois podem escolher ao mesmo tempo)
  async setAlbumPhoto(foto, incluir) {
    await setDoc(doc(db, ...ALBUM_DOC), { fotos: incluir ? arrayUnion(foto) : arrayRemove(foto), atualizadoEm: serverTimestamp() }, { merge: true });
  },

  // Público: escuta as fotos arquivadas ([] se ainda não existe)
  subscribeToArchive(callback, onError) {
    return onSnapshot(doc(db, ...ARQUIVO_DOC), (snap) => callback(snap.data()?.fotos || []), onError);
  },

  // Admin: arquiva/restaura uma foto
  async setArchivedPhoto(foto, arquivar) {
    await setDoc(doc(db, ...ARQUIVO_DOC), { fotos: arquivar ? arrayUnion(foto) : arrayRemove(foto), atualizadoEm: serverTimestamp() }, { merge: true });
  },

  async importGuests(guests) {
    for (let i = 0; i < guests.length; i += 400) {
      const batch = writeBatch(db);
      guests.slice(i, i + 400).forEach(({ id, ...data }) => batch.set(doc(db, CONVIDADOS, id), data, { merge: true }));
      await batch.commit();
    }
    return { success: true, count: guests.length };
  },

  async deleteGuests(ids) {
    for (let i = 0; i < ids.length; i += 400) {
      const batch = writeBatch(db);
      ids.slice(i, i + 400).forEach((id) => batch.delete(doc(db, CONVIDADOS, id)));
      await batch.commit();
    }
    return { success: true, count: ids.length };
  },
};

/**
 * Autenticação do admin (Google). As regras do Firestore só liberam
 * leitura/edição para o e-mail definido em firestore.rules.
 */
export const authService = {
  signIn: () => signInWithPopup(auth, new GoogleAuthProvider()),
  signOut: () => signOut(auth),
  onChange: (callback) => onAuthStateChanged(auth, callback),
};
