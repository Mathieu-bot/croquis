# language: fr
Fonctionnalité: Un dossier partagé ne perd rien

  Contexte:
    Étant donné un dossier partagé contenant « plan » avec le texte « v1 »

  Scénario: Une modification de chaque côté suit l'autre
    Quand je remplace « plan » par « mon v2 »
    Et le dossier se synchronise
    Alors « plan » vaut « mon v2 » des deux côtés

  Scénario: Deux modifications en même temps sont toutes les deux gardées
    Quand je remplace « plan » par « le mien »
    Et un membre remplace « plan » par « le sien »
    Et le dossier se synchronise
    Alors « plan » vaut « le sien » des deux côtés
    Et le texte « le mien » existe encore des deux côtés

  Scénario: Une suppression ne l'emporte pas sur une modification
    Quand je supprime « plan »
    Et un membre remplace « plan » par « retravaillé »
    Et le dossier se synchronise
    Alors « plan » vaut « retravaillé » des deux côtés

  Scénario: Une coupure du serveur pendant la synchronisation
    Quand je remplace « plan » par « le mien »
    Et un membre remplace « plan » par « le sien »
    Et le serveur tombe après 2 requêtes pendant la synchronisation
    Et le dossier se synchronise
    Alors le texte « le mien » existe encore des deux côtés
    Et le texte « le sien » existe encore des deux côtés
