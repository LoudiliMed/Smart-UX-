# Sequence utilisateur -- BioBot (Authentification)

## Acteurs

- Utilisateur (personnel hospitalier)
- BioBot (ecran de connexion)
- Serveur (`POST /api/auth`, `/api/auth/visage`, `/api/login/simulate`, `/api/refresh`)
- SQLite (`staff_credentials`)

## Methodes d'authentification

BioBot propose trois methodes : Biometrie, Badge RFID, Mot de passe.
- Mot de passe : verifie par le serveur (scrypt).
- Biometrie : le navigateur calcule l'empreinte du visage, le serveur la compare.
- Badge RFID : simule, eteint en production.

Chaque methode delivre un jeton JWT de 15 min, renouvele par un cookie httpOnly de 7 jours.
Apres 5 echecs sur un compte, il faut attendre 15 min.

---

## Sequence : Connexion par mot de passe

```
Utilisateur              BioBot                  Serveur              SQLite
    |                       |                       |                    |
    |-- selectionne         |                       |                    |
    |   "Mot de passe" ---->|                       |                    |
    |                       |                       |                    |
    |-- saisit login ------>|                       |                    |
    |   (nom, prenom        |                       |                    |
    |    ou matricule)      |                       |                    |
    |                       |                       |                    |
    |-- saisit mot -------->|                       |                    |
    |   de passe            |                       |                    |
    |                       |                       |                    |
    |-- clique "Connexion"->|                       |                    |
    |                       |-- POST /api/auth ---->|                    |
    |                       |   {login, password}   |                    |
    |                       |                       |-- SELECT           |
    |                       |                       |   password_hash -->|
    |                       |                       |   WHERE staff_id   |
    |                       |                       |<-- hash -----------|
    |                       |                       |                    |
    |                       |                       |-- scrypt.verify    |
    |                       |                       |   (password, hash) |
    |                       |                       |                    |
    |                       |<-- {user, jeton JWT} -|                    |
    |                       |                       |                    |
    |                       |-- sessionStorage      |                    |
    |                       |   .setItem(user)      |                    |
    |                       |                       |                    |
    |                       |-- demarre timer       |                    |
    |                       |   inactivite 15 min   |                    |
    |                       |                       |                    |
    |<-- affiche interface -|                       |                    |
    |   principale          |                       |                    |
```

## Sequence : Echec de connexion

```
Utilisateur              BioBot                  Serveur
    |                       |                       |
    |-- saisit identifiants |                       |
    |   incorrects -------->|                       |
    |                       |-- POST /api/auth ---->|
    |                       |                       |
    |                       |<-- 401 {error} -------|
    |                       |                       |
    |<-- affiche message ---|                       |
    |   "Identifiant        |                       |
    |    inconnu." ou       |                       |
    |   "Mot de passe       |                       |
    |    incorrect."        |                       |
```

## Sequence : Deconnexion automatique (inactivite)

```
Utilisateur              SmartUXBots
    |                       |
    |   (aucune activite    |
    |    pendant 15 min)    |
    |                       |
    |                       |-- clearTimeout
    |                       |-- sessionStorage
    |                       |   .removeItem(user)
    |                       |-- setAuthenticatedUser(null)
    |                       |
    |<-- retour ecran ------|
    |   de connexion        |
```

## Sequence : Rechargement de page

```
Utilisateur              SmartUXBots
    |                       |
    |-- recharge la page -->|
    |                       |
    |                       |-- sessionStorage
    |                       |   .getItem("sillage_user")
    |                       |
    |                       |-- si present :
    |                       |   JSON.parse -> user
    |                       |   -> interface principale
    |                       |
    |                       |-- si absent :
    |                       |   -> ecran de connexion
```

## Compte de demo

Login : `admin` | Mot de passe : `admin`
