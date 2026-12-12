# language: fr
Fonctionnalité: L'assistant lit les mots de la personne, et eux seuls

  Scénario: Une sélection limite la lecture
    Étant donné une note « acheter du riz »
    Et une note « rappeler Ana »
    Quand je sélectionne « rappeler Ana » et demande un résumé
    Alors l'assistant lit exactement « rappeler Ana »

  Scénario: Ce que l'assistant a dessiné n'est pas pris pour une note
    Étant donné une note « acheter du riz »
    Et une fiche de l'assistant « riz : céréale »
    Quand je demande un résumé
    Alors l'assistant lit exactement « acheter du riz »

  Scénario: Une fiche corrigée redevient la mienne
    Étant donné une note « acheter du riz »
    Et une fiche de l'assistant « riz : céréale »
    Et je réécris « riz : céréale » en « riz complet »
    Quand je demande un résumé
    Alors l'assistant lit « riz complet »
    Et l'assistant lit « acheter du riz »
