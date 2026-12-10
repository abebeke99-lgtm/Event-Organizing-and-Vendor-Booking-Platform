// Quick check if backend test files exist and have valid syntax
const fs = require('fs');
const path = require('path');

const testDir = path.join('backend', 'test');
const files = fs.readdirSync(testDir).filter(f => f.endsWith('.test.js'));

console.log(`Found ${files.length} test files in ${testDir}`);
console.log('First 5 files:', files.slice(0, 5));

// Check if they can be required (syntax check)
for (const file of files.slice(0, 3)) {
    try {
        const fullPath = path.join(testDir, file);
        // Just check if the file can be read
        const content = fs.readFileSync(fullPath, 'utf-8');
        console.log(`\n${file}: ${content.substring(0, 100)}...`);
    } catch (e) {
        console.log(`${file}: Error - ${e.message}`);
    }
}