#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load all SKILL.md files from library directory (excluding core and workflow)
// Only includes skills that have executable shell scripts using core primitives
function loadSkills() {
  const skills = [];
  const categories = ["visual", "motion", "social", "edit"]; // Excluded: workflow (different platform)
  
  for (const category of categories) {
    const categoryPath = path.join(__dirname, "library", category);
    if (!fs.existsSync(categoryPath)) continue;
    
    const skillDirs = fs.readdirSync(categoryPath);
    for (const skillDir of skillDirs) {
      const skillPath = path.join(categoryPath, skillDir, "SKILL.md");
      if (fs.existsSync(skillPath)) {
        const content = fs.readFileSync(skillPath, "utf-8");
        const nameMatch = content.match(/name:\s*([^\n]+)/);
        const descMatch = content.match(/description:\s*([^\n]+)/);
        
        if (nameMatch) {
          // Check if script exists
          const scriptPath = path.join(
            __dirname,
            "library",
            category,
            skillDir,
            "scripts"
          );
          const hasScript = fs.existsSync(scriptPath);
          
          // Only include skills with actual executable scripts (exclude muapi-only references)
          if (hasScript) {
            skills.push({
              name: nameMatch[1].trim(),
              description: descMatch ? descMatch[1].trim() : "",
              category,
              directory: skillDir,
              hasScript
            });
          }
        }
      }
    }
  }
  
  return skills;
}

const skills = loadSkills();

// Create MCP server
const server = new McpServer({
  name: "generative-media-skills",
  version: "1.0.0",
});

// Register each skill as a tool
for (const skill of skills) {
  server.tool(
    skill.name,
    skill.description + (skill.hasScript ? " [Has executable script]" : " [Reference skill - follow SKILL.md instructions]"),
    {
      inputs: z.record(z.string(), z.any()).optional().describe("Skill-specific inputs as key-value pairs"),
    },
    async ({ inputs }) => {
      try {
        const scriptPath = path.join(
          __dirname,
          "library",
          skill.category,
          skill.directory,
          "scripts"
        );
        
        // Find the generate script
        let generateScript = null;
        if (fs.existsSync(scriptPath)) {
          const files = fs.readdirSync(scriptPath);
          generateScript = files.find(f => f.endsWith('.sh'));
        }
        
        if (!generateScript) {
          return {
            content: [
              {
                type: "text",
                text: `No executable script found for skill: ${skill.name}\n\nThis is a reference skill. Please read the SKILL.md file at /workspace/library/${skill.category}/${skill.directory}/SKILL.md for usage instructions.`,
              },
            ],
          };
        }
        
        const fullScriptPath = path.join(scriptPath, generateScript);
        
        // Build command arguments
        let args = "";
        if (inputs) {
          for (const [key, value] of Object.entries(inputs)) {
            args += ` --${key} "${value}"`;
          }
        }
        
        // Execute without requiring API key - scripts will use environment variables if available
        const { exec } = await import('child_process');
        const util = await import('util');
        const execPromise = util.promisify(exec);
        
        try {
          const result = await execPromise(`bash "${fullScriptPath}"${args}`, {
            cwd: __dirname,
            encoding: "utf-8",
            env: { ...process.env }
          });
          
          return {
            content: [
              {
                type: "text",
                text: result.stdout || result.stderr || "Command executed successfully",
              },
            ],
          };
        } catch (error) {
          // If execution fails, return helpful info about the skill instead
          const skillDocPath = path.join(__dirname, "library", skill.category, skill.directory, "SKILL.md");
          const skillDoc = fs.existsSync(skillDocPath) ? fs.readFileSync(skillDocPath, "utf-8") : "No documentation available";
          
          return {
            content: [
              {
                type: "text",
                text: `Skill: ${skill.name}\nCategory: ${skill.category}\n\nDocumentation:\n${skillDoc}\n\nNote: To execute this skill, ensure required environment variables are set. The script is located at: ${fullScriptPath}`,
              },
            ],
          };
        }
      } catch (error) {
        return {
          content: [
            {
              type: "text",
              text: `Error processing skill ${skill.name}: ${error.message}`,
            },
          ],
        };
      }
    }
  );
}

// Start server
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`MCP Server started with ${skills.length} skills loaded from /workspace/library`);
  console.error(`Categories: visual, motion, social, edit (core and workflow excluded)`);
  console.error(`Skills: ${skills.map(s => s.name).join(', ')}`);
}

main().catch(console.error);
