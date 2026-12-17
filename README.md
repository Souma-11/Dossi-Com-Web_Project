# 🏥 Dossi'Com — Gestion des Urgences Hospitalières

Application web complète de gestion et de suivi du parcours patient aux urgences hospitalières.  
**Projet Web INDP2 — SUP'COM — Groupe 6** (*Wassim Ben Ameur · Wassim Triki*)

**État du projet :** Phase 2 (Métier) ✅ · Phase 3 (Auth JWT + RBAC) ✅ · Phase 4 (Frontend ↔ Backend + Temps réel) ✅ · Phase 5 (UI, Accessibilité WCAG AA, Responsive & Performance) ✅ · Validation locale & accès distant multi-postes ✅

---

## 📌 Présentation du Projet

**Dossi'Com** est une solution numérique conçue pour fluidifier la prise en charge des patients aux urgences hospitalières, depuis l'admission administrative jusqu'à la sortie ou l'hospitalisation.

Le système intègre un contrôle d'accès basé sur les rôles (**RBAC — Role-Based Access Control**) et sécurise les échanges de données médicales sensibles grâce à une authentification *stateless* par **JSON Web Token (JWT)** et au hachage des mots de passe avec **bcrypt**. La Phase 4 ajoute la synchronisation temps réel **Socket.io** entre les postes et les parcours métiers (accueil, triage P1–P4, file d'attente dédiée avec respect du secret médical, alertes critiques d'aggravation sans confirmation intermédiaire, consultation médicale, supervision et espace patient complet), tandis que la Phase 5 garantit la conformité d'accessibilité **WCAG AA**, l'ergonomie mobile (**375 px**) et l'optimisation des performances (*Code Splitting* `React.lazy`).

---

## 🚀 Installation et lancement en local

### Prérequis
* **Node.js** ≥ 18
* **PostgreSQL** installé et démarré (port `5432` par défaut)
* *(Optionnel — accès distant)* **cloudflared** pour exposer temporairement le serveur via un Cloudflare Quick Tunnel

### 1. Backend (`server/`)
```bash
cd server
npm install
cp .env.example .env     # puis adapter DB_USER / DB_PASSWORD / JWT_SECRET / SEED_PASSWORD
node setupDb.js          # crée la base « dossicom », les tables et les box
npm run seed             # crée les comptes de démonstration et un patient test
npm run dev              # mode développement : démarre l'API sur http://localhost:5000
```

> **Configuration de `server/.env` :**
> * `DB_PASSWORD` : si votre mot de passe PostgreSQL contient `#` ou des espaces, entourez la valeur de guillemets (`DB_PASSWORD="..."`).
> * `JWT_SECRET` : générez une clé aléatoire hexadécimale de 96 caractères avec :
>   ```bash
>   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
>   ```
> * `SEED_PASSWORD` : mot de passe appliqué aux comptes créés ou réinitialisés par `npm run seed`.
> * `SEED_RESET_PASSWORDS=true` : à activer **uniquement** pour forcer la mise à jour des mots de passe des comptes existants lors d'un `npm run seed`, puis à supprimer immédiatement de `server/.env`.
> * **Ne jamais commiter `server/.env` ni `client/.env` sur Git.**

### 2. Frontend (`client/`) — Mode développement
Dans un second terminal :
```bash
cd client
npm install
cp .env.example .env     # les valeurs par défaut conviennent en local
npm run dev              # ouvre l'application sur http://localhost:5173
```

### 3. Mode démonstration (build statique React servi par Express)
Pour servir l'API, Socket.io et l'interface compilée (`client/dist`) depuis un seul serveur sur le port **`5000`** :

1. **Compiler le frontend (`client/`)** *(à refaire après chaque modification dans `client/`)* :
   ```bash
   cd client
   npm run build
   ```
2. **Démarrer le serveur Express (`server/`)** :
   ```bash
   cd ..\server
   npm start              # exécute node src/app.js
   ```
3. **Vérifier localement** :
   * Santé de l'API : `http://localhost:5000/api/health` (`"status": "OK"`)
   * Application : `http://localhost:5000`

### 4. Accès distant temporaire multi-postes / mobile (Cloudflare Quick Tunnel)
Laissez le terminal `npm start` ouvert, puis dans un **2ᵉ terminal** :

1. **Installer `cloudflared` (Windows)** *(si non installé)* :
   ```powershell
   winget install -e --id Cloudflare.cloudflared
   ```
   *(Rechargez `PATH` ou ouvrez un nouveau terminal après l'installation pour que la commande `cloudflared` soit reconnue.)*
2. **Ouvrir le tunnel vers le port `5000`** :
   ```powershell
   cloudflared tunnel --url [http://127.0.0.1:5000](http://127.0.0.1:5000)
   ```
   *(Option sécurité à partir de `cloudflared 2026.9.2` : ajoutez `--allowed-mail "adresse@exemple.tn"` — plusieurs adresses séparées par des virgules ou un domaine `'*@domaine.tn'` — pour exiger un code PIN envoyé par email sur les sessions navigateur interactives.)*
3. **Tester sur un second appareil** (téléphone 4G/5G ou autre PC) :
   Ouvrez l'URL temporaire `https://xxxxx.trycloudflare.com/api/health`, puis `https://xxxxx.trycloudflare.com`.
4. **Arrêter le partage** : appuyez sur `Ctrl + C` dans les deux terminaux à la fin de la démonstration.

> **Bon à savoir (Quick Tunnels) :** URL différente à chaque redémarrage, aucune garantie de disponibilité, jusqu'à **200 requêtes simultanées** (erreur `429` au-delà), pas de support *Server-Sent Events* (SSE), mais les connexions **WebSocket** (utilisées par Socket.io) sont prises en charge. Si une erreur `DNS_PROBE_FINISHED_NXDOMAIN` apparaît juste après la création du lien, patientez quelques minutes puis videz le cache DNS (`ipconfig /flushdns` et `chrome://net-internals/#dns` → *Clear host cache*).

### Comptes de démonstration
Après `npm run seed`, les 5 comptes de test utilisent le mot de passe défini dans la variable **`SEED_PASSWORD`** de `server/.env`.

| Rôle | Email |
| :--- | :--- |
| **Accueil** | `accueil@dossicom.tn` |
| **Infirmier** | `infirmier@dossicom.tn` |
| **Médecin** | `medecin@dossicom.tn` |
| **Responsable** | `responsable@dossicom.tn` |
| **Patient** | `patient@dossicom.tn` |

### Commandes utiles

| Dossier | Commande | Rôle |
| :--- | :--- | :--- |
| `client/` | `npm run dev` | Serveur de développement Vite |
| `client/` | `npm run build` | Build de production (dossier `dist/`) |
| `client/` | `npm run preview` | Prévisualiser le build (utile pour Lighthouse) |
| `client/` | `npm run lint` | Vérification ESLint |
| `server/` | `npm run seed` | Initialiser / vérifier les données de démonstration dans PostgreSQL |
| `server/` | `npm start` | Démarrer Express (`node src/app.js`) avec le build statique `client/dist` |

---

## 🖥️ Fonctionnalités et parcours UI/UX clés

* **Tableau de bord public (`PublicDashboard.jsx` — `/`)** : indicateurs agrégés et anonymisés du service, masquage conditionnel de la section « Accès aux espaces » et des boutons d'accès à l'Extranet / « Ouvrir mon Espace… » pour les utilisateurs déjà connectés.
* **Navigation adaptative (`Navbar.jsx`)** : ancres « Le service » et « Accès aux espaces » affichées uniquement sur `/`, en-tête épuré sans liens centraux sur les écrans d'authentification (`/login` avec retour discret `← Tableau public` et `/register`), menu adapté par rôle et badges d'alertes en direct pour les profils infirmier et responsable.
* **File d'attente dédiée (`FileAttentePage.jsx` — `/file-attente`)** : page protégée pour le personnel (`accueil`, `infirmier`, `medecin`, `responsable`) avec compteurs KPI, recherche par dossier/nom/prénom, filtres par statut (`Tous`, `Nouveau`, `En attente`, `En consultation`), état des salles/box lorsque disponible et **protection du secret médical** pour le profil Accueil (vue administrative sans priorité P1–P4).
* **Espace Patient (`PatientDashboard.jsx` — `/patient`)** :
  * Parcours en 4 étapes (*Enregistré*, *Trié*, *En consultation*, *Sortie*) avec position temps réel dans la file et estimation indicative du temps d'attente.
  * Priorité affichée sous **forme simplifiée** (libellés compréhensibles au lieu des codes techniques P1–P4).
  * Salle et médecin désignés, encadré **Consignes**, section **Informations médicales autorisées** (examens et résultats validés), historique **Mes passages précédents** et formulaire **Avis et réclamations** avec réponses du service.
  * Bouton d'alerte immédiate **« Mon état s'aggrave »** exécuté en un clic (sans formulaire de confirmation intermédiaire), avec notification instantanée de prise en compte et repli de persistance locale.
* **Espace Responsable (`ResponsableDashboard.jsx` — `/responsable`)** : actions de maintenance des salles (**Déclarer** / **Clôturer**) avec bascule immédiate de l'état (*Opérationnelle* ↔ *En maintenance*), mise à jour du compteur *Salles hors service*, persistance locale de repli (`localStorage`), bandeaux de statut/erreur et traçabilité dans le **Journal d'événements** en lecture seule et l'historique par salle.

---

## 🔌 Endpoints API principaux

| Méthode | Route | Accès | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Santé du serveur |
| `POST` | `/api/auth/register` | Public | Création d'un compte patient |
| `POST` | `/api/auth/login` | Public | Connexion + JWT |
| `GET` | `/api/auth/me` | Authentifié | Profil de l'utilisateur |
| `GET` | `/api/stats/public` | Public | Statistiques du tableau de bord public |
| `POST` | `/api/patients` | Accueil, responsable | Enregistrement d'un patient |
| `GET` | `/api/patients` | Authentifié | File d'attente (filtrée selon le rôle) |
| `GET` | `/api/patients/:id` | Authentifié | Dossier d'un patient |
| `PATCH` | `/api/patients/:id/triage` | Infirmier, responsable | Triage P1–P4 et constantes |
| `PATCH` | `/api/patients/:id/consultation` | Médecin, responsable | Diagnostic et clôture |
| `POST` | `/api/patients/:id/aggravation` | Patient | Signalement « Mon état s'aggrave » |
| `GET` | `/api/lits` | Personnel | Liste des box |
| `PATCH` | `/api/lits/:id` | Responsable | Mise à jour de l'état d'un box |

---

## 🏗️ Architecture Globale

```text
Dossi’Com/
├── client/                     # Frontend (React 19, Vite 8, Tailwind CSS)
│   ├── public/
│   │   ├── images/             # Visuels des espaces métiers (accueil, infirmier, médecin, responsable, patient)
│   │   └── ...                 # Favicon et icône institutionnelle
│   ├── src/
│   │   ├── assets/             # Logo officiel Dossi'Com
│   │   ├── components/
│   │   │   ├── common/         # Navbar (menu burger mobile, adaptative par rôle & auth), Footer, ProtectedRoute, AnimatedBackground, Toast, Modal
│   │   │   ├── patients/       # TriageModal, ConsultationModal   (Phase 4)
│   │   │   ├── lits/           # LitModal (états des box)          (Phase 4)
│   │   │   └── ui/             # PriorityBadge (charte P1–P4), StatusBadge
│   │   ├── context/
│   │   │   ├── AuthContext.jsx     # Session JWT + persistance F5  (Phase 3)
│   │   │   └── SocketContext.jsx   # Temps réel Socket.io          (Phase 4)
│   │   ├── data/
│   │   │   └── mockData.js     # Jeu de données de repli et démonstration (UR-2026-0001 à UR-2026-0007)
│   │   ├── hooks/
│   │   │   ├── useApi.js           # Chargement API + temps réel + polling 15 s
│   │   │   └── useDossiComSync.js  # Synchronisation globale temps réel (stats publiques & alertes)
│   │   ├── pages/
│   │   │   ├── PublicDashboard.jsx, LoginPage.jsx, RegisterPage.jsx       # Chargement immédiat
│   │   │   ├── AccueilDashboard.jsx, InfirmierDashboard.jsx,              # Chargement React.lazy
│   │   │   │   MedecinDashboard.jsx, ResponsableDashboard.jsx,
│   │   │   │   PatientDashboard.jsx
│   │   │   └── FileAttentePage.jsx                                        # Route /file-attente (React.lazy)
│   │   ├── services/
│   │   │   ├── api.js              # Requêtes HTTP + jeton JWT automatique
│   │   │   ├── authService.js      # Gestion des sessions et rôles utilisateurs
│   │   │   └── urgenceService.js   # Requêtes métier urgences (stats, file, maintenance, avis, alertes)
│   │   ├── utils/              # triage.js (suggestion P1–P4), format.js
│   │   └── App.jsx             # Routage RBAC (incl. /file-attente) + AnimatedBackground + React.lazy / Suspense
│   ├── package.json
│   ├── .env.example            # VITE_API_URL / VITE_SOCKET_URL
│   └── vite.config.js          # Proxy Vite API + WebSocket
│
├── server/                     # Backend API REST (Node.js, Express, PostgreSQL)
│   ├── config/
│   │   └── db.js               # Pool de connexion PostgreSQL (pg)
│   ├── database.sql            # Schéma relationnel complet et idempotent PostgreSQL
│   ├── setupDb.js              # Initialisation automatisée de la base PostgreSQL
│   ├── seed.js                 # Peuplement de la base (comptes, box, patients)
│   ├── src/
│   │   ├── controllers/        # auth, patient, lit, stats
│   │   ├── middleware/         # verifyToken (JWT) & checkRole (RBAC)
│   │   ├── models/             # User, Patient, DossierUrgence, Lit (requêtes SQL)
│   │   ├── routes/             # /auth, /patients, /lits, /stats
│   │   ├── socket/socket.js    # Socket.io + émission d'événements (Phase 4)
│   │   └── app.js              # Express + Helmet + CORS + serveur HTTP partagé + statique client/dist
│   ├── .env.example            # Variables d'environnement PostgreSQL, JWT & seed
│   └── package.json
│
└── README.md                   # Documentation du projet
```

---

## ✅ Qualité, performance et maintenance

* **Build de production (`vite v8.3.8`)** : `74` modules transformés en **`2,11 s`**.
  * Bundle principal (`index-*.js`) : **`374,25 kB`** (`114,35 kB` gzip)
  * Feuille de style (`index-*.css`) : **`41,46 kB`** (`8,36 kB` gzip)
  * Page d'entrée (`index.html`) : **`0,84 kB`** (`0,43 kB` gzip)
* **Code splitting (`React.lazy` + `Suspense`)** :
  * `PriorityBadge` : `1,90 kB` (`0,83 kB` gzip)
  * `FileAttentePage` (`/file-attente`) : `10,78 kB` (`3,26 kB` gzip)
  * `ResponsableDashboard` : `11,87 kB` (`3,29 kB` gzip)
  * `AccueilDashboard` : `15,89 kB` (`3,78 kB` gzip)
  * `MedecinDashboard` : `19,00 kB` (`4,93 kB` gzip)
  * `InfirmierDashboard` : `19,49 kB` (`5,19 kB` gzip)
  * `PatientDashboard` : `22,65 kB` (`5,72 kB` gzip)
* **ESLint** : `npm run lint` sans erreur ni avertissement.
* **Responsive** : menu burger sur mobile et tablette, mise en page adaptée jusqu'à 375 px.
* **Accessibilité** : attributs ARIA, rôles `alert` / `status` / `dialog`, priorités P1–P4 toujours accompagnées d'un libellé (et simplifiées côté patient).
* **Points de maintenance non bloquants** :
  * Remplacer l'import par défaut de `express-rate-limit` dans `server/src/app.js` par l'import nommé (`const { rateLimit } = require('express-rate-limit');`) pour supprimer l'avertissement `WRN_ERL_DEPRECATED_DEFAULT_EXPORT` (déprécié depuis `express-rate-limit` `8.7.6`).
  * Vérifier avec `cd client && npm audit --omit=dev` si les 6 vulnérabilités signalées lors de `npm install` (`3 moderate, 2 high, 1 critical`) concernent la production ou uniquement les outils de développement.