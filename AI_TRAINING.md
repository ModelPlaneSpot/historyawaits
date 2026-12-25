# Game AI training

The weekly GitHub Actions job trains two small CPU models using synthetic,
game-specific examples. It requires no paid model API.

- The diplomatic model learns a linear classifier from labeled diplomatic
  scenarios. IGPT uses its predictions as a bounded adjustment to eligible
  diplomatic choices. Existing game rules still determine eligibility.
- The intent model learns word and word-pair weights from curated command
  examples. High-confidence predictions provide a fallible hint to Qwen's
  command parser. They never execute commands directly.

Run training locally from the repository root:

    npx tsx --tsconfig tsconfig.json scripts/train-diplomatic-model.ts --promote
    npx tsx --tsconfig tsconfig.json scripts/train-command-intent.ts --promote
    npm test
    npm run build

Without --promote, the scripts only evaluate. The diplomatic trainer varies
synthetic scenarios by week and compares against a fixed validation set.
The intent trainer uses a fixed set of curated examples. Add new reviewed
examples to its training and validation lists to expand coverage.

The workflow proposes and merges only improved weight files after tests and
build pass, subject to repository rules. Synthetic validation measures
agreement with the supplied labels. It does not prove geopolitical realism.
Neither script fine-tunes Qwen's language-model parameters.
