// migrate-role-balance.js - FINAL FIXED VERSION
const mongoose = require('mongoose');
const User = require('./server/Model/User');

const db = 'mongodb+srv://marcelpolocha1:081358pius@cluster0.f9a85hv.mongodb.net/victorymasitrade';

async function migrate() {
  try {
    console.log('🚀 Starting migration...');

    await mongoose.connect(db);
    console.log('✅ Connected to MongoDB');

    const users = await User.find({});
    console.log(`Found ${users.length} users`);

    let updated = 0;
    let adminSet = false;

    for (const user of users) {
      let changed = false;

      // === FIX ROLE ===
      let currentRole = [];

      if (Array.isArray(user.role)) {
        currentRole = user.role;
      } else if (typeof user.role === 'string') {
        // Handle corrupted string like "[ 'user, admin' ]" or "user, admin"
        const cleaned = user.role.replace(/[\[\]']/g, '').trim();
        currentRole = cleaned.split(',').map(r => r.trim());
      }

      // Set proper array
      if (user.email === 'support@masi-tradies.com') {
        if (!currentRole.includes('admin')) {
          user.role = ['admin'];
          changed = true;
          adminSet = true;
          console.log(`👑 Set ADMIN role for: ${user.email}`);
        }
      } else {
        if (!currentRole.includes('user') || currentRole.length !== 1) {
          user.role = ['user'];
          changed = true;
        }
      }

      // === FIX BALANCE (Number → String) ===
      if (typeof user.balance === 'number' || user.balance === null || user.balance === undefined) {
        const num = parseFloat(user.balance) || 0;
        user.balance = num.toFixed(2);
        changed = true;
        console.log(`💰 Converted balance for ${user.email}: ${num} → ${user.balance}`);
      } else if (typeof user.balance === 'string') {
        const num = parseFloat(user.balance);
        if (!isNaN(num)) {
          const clean = num.toFixed(2);
          if (clean !== user.balance) {
            user.balance = clean;
            changed = true;
          }
        }
      }

      if (changed) {
        await user.save();
        updated++;
      }
    }

    console.log('\n🎉 Migration completed successfully!');
    console.log(`Total users processed : ${users.length}`);
    console.log(`Users updated        : ${updated}`);
    if (adminSet) console.log('✅ Admin account (support@masi-tradies.com) role has been set.');
    else console.log('⚠️  Admin email was not found in the database.');

    await mongoose.connection.close();
    console.log('🔌 Database connection closed.');
    process.exit(0);

  } catch (error) {
    console.error('❌ Migration failed:', error.message);
    process.exit(1);
  }
}

migrate();