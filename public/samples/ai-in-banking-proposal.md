# Proposal: The Importance of AI in Banking

A four-week student project showing why AI matters in banking, through one of its clearest uses: catching credit card fraud.

## Why it matters

- Payment card fraud cost $33.41 billion worldwide in 2024 (Nilson Report, January 2026), and losses are projected to reach $41.06 billion by 2030.
- The United States had 41.87% of global card fraud losses in 2024 but only 26.31% of card volume (Nilson Report, via Deepstrike).
- Generative AI could add $200 billion to $340 billion of value to banking every year (McKinsey).

## Dataset

Credit Card Fraud Detection (Machine Learning Group, Université Libre de Bruxelles, with Worldline):

- 284,807 card transactions made over two days in September 2013 by European cardholders
- 492 are fraud: 0.172% of all transactions
- 28 anonymised features (V1 to V28), plus Time and Amount; Class is 1 for fraud, 0 otherwise
- Download: https://www.kaggle.com/datasets/mlg-ulb/creditcardfraud or https://www.openml.org/d/1597
- Measure results with the area under the precision-recall curve (AUPRC), not accuracy

## Objectives

1. Explain how large card fraud losses are and why fraud is hard to find.
2. Clean the data and deal with the very low fraud rate.
3. Show with statistics how fraud transactions differ from normal ones.
4. Train a fraud detection model and report AUPRC, precision and recall.
5. Present the results in an Excel dashboard and an AI-assistant demo.
6. Make the case for AI in banking in a final report, including its risks and limits.

## Tasks

Questline assigns each task by skill level and available hours. Skill levels go from 1 (beginner) to 5 (expert); the number in brackets is the minimum level needed.

| # | Task | Week | Skills | Hours |
| --- | --- | --- | --- | --- |
| 1 | Project plan and team coordination | 1 | Project tools (3) | 2 |
| 2 | Load and explore the fraud dataset | 1 | Python (3), SQL (3) | 3 |
| 3 | Clean the data and handle class imbalance | 2 | Data cleaning (3) | 3 |
| 4 | Statistical analysis of fraud patterns | 2 | Statistics (3) | 3 |
| 5 | Train and evaluate the fraud detection model | 3 | Machine learning (3), Predictive analytics (3) | 3 |
| 6 | Excel results dashboard | 3 | Excel (3) | 2 |
| 7 | AI assistant demo for fraud questions | 3 | LLMs and AI agents (3) | 3 |
| 8 | Final report and presentation | 4 | Storytelling with data (3) | 3 |

## Timeline

- Week 1: plan and load the data. Milestone: data loaded.
- Week 2: clean the data and analyse fraud patterns. Milestone: findings ready.
- Week 3: train the model, build the dashboard and the AI-assistant demo. Milestone: model evaluated.
- Week 4: final report and presentation. Milestone: presented.

## Risks

- Accuracy can look high while fraud is missed, so the model is judged by AUPRC, precision and recall.
- The data covers two days in 2013, so results are a demonstration, not a statement about fraud today.
- Features are anonymised, so the model cannot explain why a transaction looks like fraud.
- False alarms block honest customers; they are reported next to the fraud caught.
