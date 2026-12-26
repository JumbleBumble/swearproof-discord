import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    eslint.configs.recommended,
    tseslint.configs.recommended,
    { rules: { '@typescript-eslint/no-explicit-any': 'off' } },
    {
        ignores: [
            'dist/**',
            'node_modules/**',
            'coverage/**',
            '.cache/**',
            'reports/**',
            'data/**',
        ],
    },
    {
        files: ['**/*.ts'],
        languageOptions: {
            parserOptions: {
                project: './tsconfig.eslint.json',
                tsconfigRootDir: import.meta.dirname,
            },
        },
    },
    {
        files: ['**/*.mjs'],
        languageOptions: {
            globals: {
                Buffer: 'readonly',
                console: 'readonly',
                fetch: 'readonly',
                process: 'readonly',
                setTimeout: 'readonly',
            },
        },
    },
);
