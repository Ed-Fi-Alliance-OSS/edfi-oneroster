#!/bin/bash

# PostgreSQL OneRoster Materialized Views Deployment Script
# Deploys PostgreSQL materialized views for OneRoster API
# Supports Ed-Fi Data Standard 4, 5 and 6

# Parse command line arguments for data standard
args=("$@")
dataStandard="ds5" # default

# Parse arguments: first arg might be data standard (ds4/ds5/ds6)
if [[ ${#args[@]} -gt 0 ]]; then
    if [[ "${args[0]}" == "ds4" || "${args[0]}" == "ds5" || "${args[0]}" == "ds6" ]]; then
        dataStandard="${args[0]}"
    else
        echo "❌ Invalid data standard: ${args[0]}"
        echo "Usage: $0 [ds4|ds5|ds6]"
        echo "Examples:"
        echo "  $0 ds4    # Deploy to DS4 database"
        echo "  $0 ds5    # Deploy to DS5 database (default)"
        echo "  $0 ds6    # Deploy to DS6 database"
        echo "  $0        # Deploy to DS5 database (default)"
        exit 1
    fi
fi

# Load appropriate environment files based on data standard
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
project_root="$(dirname "$script_dir")"

# Function to safely load .env file
load_env_file() {
    local env_file="$1"
    local line_num=1

    while IFS= read -r line || [[ -n "$line" ]]; do
        # Skip empty lines and comments
        if [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]]; then
            ((line_num++))
            continue
        fi

        # Check if line contains an equals sign
        if [[ "$line" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]]; then
            # Extract variable name and value
            var_name="${line%%=*}"
            var_value="${line#*=}"

            # Export the variable
            export "$var_name"="$var_value"
        else
            echo "⚠️  Skipping invalid line $line_num: $line"
        fi
        ((line_num++))
    done < "$env_file"
}

if [[ "$dataStandard" == "ds4" ]]; then
    echo "🔧 Using Ed-Fi Data Standard 4 configuration"
    if [[ -f "$project_root/.env.ds4.postgres" ]]; then
        load_env_file "$project_root/.env.ds4.postgres"
    else
        echo ".env.ds4.postgres file not found in project root"
        exit 1
    fi
elif [[ "$dataStandard" == "ds5" ]]; then
    echo "🔧 Using Ed-Fi Data Standard 5 configuration (default)"
    if [[ -f "$project_root/.env.postgres" ]]; then
        load_env_file "$project_root/.env.postgres"
    else
        echo ".env.postgres file not found in project root"
        exit 1
    fi
elif [[ "$dataStandard" == "ds6" ]]; then
    echo "🔧 Using Ed-Fi Data Standard 6 configuration"
    if [[ -f "$project_root/.env.ds6.postgres" ]]; then
        load_env_file "$project_root/.env.ds6.postgres"
    else
        echo ".env.ds6.postgres file not found in project root"
        exit 1
    fi
else
    echo "Unsupported data standard: $dataStandard"
    exit 1
fi

echo "========================================"
echo "OneRoster 1.2 PostgreSQL Deployment"
echo "========================================"
echo "📊 Data Standard: ${dataStandard^^}"
echo "Target Server: ${DB_HOST}:${DB_PORT}"
echo "Target Database: ${DB_NAME}"
echo "User: ${DB_USER}"
echo "Deployment Time: $(date -u +"%Y-%m-%dT%H:%M:%S.%3NZ")"
echo "========================================"
echo ""

# PostgreSQL connection parameters from environment
export PGHOST="$DB_HOST"
export PGPORT="$DB_PORT"
export PGUSER="$DB_USER"
export PGPASSWORD="$DB_PASS"
export PGDATABASE="$DB_NAME"

# Configure SQL files and container based on data standard
if [[ "$dataStandard" == "ds4" ]]; then
    container_name="edfi-ds4-ods"
    ds_folder="4.0.0/artifacts/pgsql"
elif [[ "$dataStandard" == "ds5" ]]; then
    container_name="ed-fi-db-ods"
    ds_folder="5.2.0/artifacts/pgsql"
elif [[ "$dataStandard" == "ds6" ]]; then
    container_name="ed-fi-db-ods"
    ds_folder="6.1.0/artifacts/pgsql"
fi

# Build ordered list of SQL files: core/ for the selected data standard
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
core_dir="$script_dir/$ds_folder/core"

sql_files=()
if [[ -d "$core_dir" ]]; then
    # Use a more portable approach instead of process substitution
    temp_file_list=$(mktemp)
    find "$core_dir" -maxdepth 1 -type f -name '*.sql' | sort -V > "$temp_file_list"
    while IFS= read -r file; do
        sql_files+=("$file")
    done < "$temp_file_list"
    rm -f "$temp_file_list"
fi

# Files that create materialized views (for validation)
materialized_view_files=(
    "academic_sessions.sql:academicsessions"
    "orgs.sql:orgs"
    "courses.sql:courses"
    "classes.sql:classes"
    "demographics.sql:demographics"
    "users.sql:users"
    "enrollments.sql:enrollments"
    "assessments.sql:assessments"
    "assessment_offerings.sql:assessmentofferings"
    "assessment_enrollments.sql:assessmentenrollments"
    "assessment_auth_orgs.sql:assessmentauthorgs"
    "users_ds4.sql:users"
    "enrollments_ds4.sql:enrollments"
)

# Function to check if a materialized view exists and has data
check_materialized_view() {
    local view_name=$1
    local sql_file=$2

    # Check if materialized view exists
    local exists=$(docker exec "$container_name" psql -U "$PGUSER" -d "$PGDATABASE" -t -c \
        "SELECT EXISTS (SELECT 1 FROM pg_matviews WHERE schemaname='oneroster12' AND matviewname='${view_name}');" 2>/dev/null | xargs)

    if [[ "$exists" != "t" ]]; then
        echo "❌ Materialized view oneroster12.${view_name} was not created by ${sql_file}"
        return 1
    fi

    # Check if materialized view has data (optional - could be empty legitimately)
    local row_count=$(docker exec "$container_name" psql -U "$PGUSER" -d "$PGDATABASE" -t -c \
        "SELECT COUNT(*) FROM oneroster12.${view_name};" 2>/dev/null | xargs)

    if [[ "$row_count" =~ ^[0-9]+$ ]]; then
        echo "✅ Materialized view oneroster12.${view_name} created successfully (${row_count} rows)"
        return 0
    else
        echo "⚠️  Materialized view oneroster12.${view_name} created but row count check failed"
        return 1
    fi
}

echo "🔌 Connecting to PostgreSQL..."

# Test connection using docker exec
if ! docker exec "$container_name" psql -U "$PGUSER" -d "$PGDATABASE" -c "SELECT 1;" > /dev/null 2>&1; then
    echo "❌ Failed to connect to PostgreSQL ($container_name)"
    echo "   Please ensure the container is running and accessible"
    exit 1
fi

echo "✅ Connected successfully"
echo ""

# Assessment rostering reads the Assessment Registration domain, new in Data Standard 5.2. Data
# Standard 5.0 and 5.1 deploy the 5.2.0 artifacts too, so its files are left out without the tables.
has_assessment_registration=$(docker exec "$container_name" psql -U "$PGUSER" -d "$PGDATABASE" -tA -c \
    "SELECT (to_regclass('edfi.assessmentadministration') IS NOT NULL)::int;" | xargs)
if [[ "$has_assessment_registration" != "0" && "$has_assessment_registration" != "1" ]]; then
    echo "❌ Could not check the ODS for the Assessment Registration tables"
    exit 1
fi
if [[ "$has_assessment_registration" != "1" ]]; then
    kept_files=()
    for file_path in "${sql_files[@]}"; do
        if [[ "$(basename "$file_path")" == assessment* ]]; then
            echo "⚠️  Skipping $(basename "$file_path"): no Assessment Registration tables (Data Standard before 5.2)"
        else
            kept_files+=("$file_path")
        fi
    done
    sql_files=("${kept_files[@]}")
    echo ""
fi


successful=0
failed=0
mv_validation_failed=0

# Execute each SQL file
for file_path in "${sql_files[@]}"; do
    sql_file="$(basename "$file_path")"
    if [[ -f "$file_path" ]]; then
        echo "⚡ Executing ${sql_file}..."

        # Copy file to container and execute it, capture output for error reporting
        exec_output=""
        if docker cp "$file_path" "$container_name":/tmp/${sql_file} 2>/dev/null; then
            exec_output=$(docker exec "$container_name" psql -U "$PGUSER" -d "$PGDATABASE" -f tmp/${sql_file} 2>&1)
            exit_code=$?
            if [[ $exit_code -eq 0 ]]; then
                echo "✅ ${sql_file} executed successfully"
                ((successful++))
                # Check if this file should create a materialized view
                for mv_entry in "${materialized_view_files[@]}"; do
                    if [[ "$mv_entry" == "${sql_file}:"* ]]; then
                        view_name="${mv_entry#*:}"
                        if ! check_materialized_view "$view_name" "$sql_file"; then
                            ((mv_validation_failed++))
                            ((failed++))
                        fi
                        break
                    fi
                done
            else
                echo "❌ Error executing ${sql_file}"
                echo "SQL Error Output:"
                echo "$exec_output" | sed 's/^/  /'
                ((failed++))
            fi
            # Clean up temp file
            docker exec "$container_name" rm -f /tmp/${sql_file} 2>/dev/null
        else
            echo "❌ Failed to copy ${sql_file} to container"
            ((failed++))
        fi
    else
        echo "⚠️  Skipping ${sql_file} (file not found)"
        ((failed++))
    fi
done

echo ""
echo "========================================"

if [[ $failed -eq 0 ]]; then
    echo "🎉 DEPLOYMENT COMPLETED SUCCESSFULLY!"
    echo "✅ All materialized views created and validated"
else
    echo "❌ DEPLOYMENT COMPLETED WITH ERRORS!"
    if [[ $mv_validation_failed -gt 0 ]]; then
        echo "⚠️  ${mv_validation_failed} materialized view validation(s) failed"
    fi
fi

echo "📊 SQL Files: ${successful} successful, ${failed} failed"
if [[ $mv_validation_failed -gt 0 ]]; then
    echo "🔍 Materialized View Validations: ${mv_validation_failed} failed"
fi
echo ""
echo "🧪 Test deployment with:"
echo "node tests/compare-database.js $dataStandard  # Test data parity"
echo "========================================"

# Exit with error code if any files failed
exit $failed
